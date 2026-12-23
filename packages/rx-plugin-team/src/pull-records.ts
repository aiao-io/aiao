/**
 * @fileoverview 数据 PR 的三方字段级合并（US-322）：记录、变更单元的正反向应用、三方合并与冲突裁决、结果增量与摘要指纹。
 *
 * @remarks
 * 规则从 Admin 协作包的 `mergeRecords()` 原样上移，只把「记录」从 Admin 的业务记录换成平台的（命名空间、实体、主键）三元组：
 * - 记录级：来源完全没动取目标；来源与目标相同、或目标没动（与起点相同）取来源；来源只动了系统字段取目标；
 *   一侧不存在（删除或新增）而另一侧改过时整条记录冲突；
 * - 字段级：同一规则逐字段比较，删除（字段不存在）与 `null` 不同；
 * - 系统字段（主键与审计时间、主体）是每台设备自己的簿记：记录级只看业务字段，字段级从不冲突——来源改过就取来源，否则取目标；
 * - 冲突选择逐个覆盖冲突；选择指向的位置不是冲突即拒绝（冲突位置变了，客户端拿的是旧预览）。
 * 记录与字段都按标识排序比较，结果与冲突的顺序只取决于三方内容。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { demandCommit, TeamCommitError } from './commit-protocol.js';
import type {
  TeamCandidateSummary,
  TeamConflict,
  TeamConflictLocation,
  TeamRecordKey,
  TeamResolution
} from './pull-protocol.js';

/**
 * 一个变更单元（交换记录里的一项）。
 *
 * @public
 */
export type TeamChangeUnit = CommitExchangeRecord['units'][number];

/**
 * 一条记录：位置与字段（变更单元补丁的落库形态，原样保存）。
 *
 * @public
 */
export interface TeamRecord extends TeamRecordKey {
  readonly fields: Readonly<Record<string, unknown>>;
}

/** 判一个字段是不是这条记录所属实体的系统字段。 */
export type TeamSystemField = (key: TeamRecordKey, field: string) => boolean;

/**
 * 记录位置的文本键：命名空间、实体与主键的 JSON 数组，三者里有什么字符都不会撞。
 *
 * @param key - 记录位置
 * @returns 文本键
 *
 * @public
 */
export const teamRecordKeyText = (key: TeamRecordKey): string =>
  JSON.stringify([key.namespace, key.entity, key.entityId]);

/** 冲突位置的文本键。 */
const locationText = (location: TeamConflictLocation): string =>
  JSON.stringify([location.namespace, location.entity, location.entityId, location.field]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * 规范化的 JSON：对象按键排序、值为 `undefined` 的键不出现，与 `jsonb` 的相等语义一致（键序不算）。
 *
 * @param value - 任意 JSON 值；`undefined` 记作 `undefined`（与「不存在」相同）
 * @returns 规范化文本
 *
 * @public
 */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (!isPlainObject(value)) return JSON.stringify(value);
  const keys = Object.keys(value)
    .filter(key => value[key] !== undefined)
    .sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

/**
 * 两个 JSON 值是否相同：与比较两边的 {@link canonicalJson} 同义，但逐项比、不拼文本，同一个对象与相同的标量当场就有结果。三方合并每条
 * 记录要把整条记录比好几回，而两侧没改的取值多半就是同一份：候选改动一万条时，拼文本比要多用几百毫秒的 CPU。
 *
 * @param a - 任意 JSON 值；`undefined` 是「不存在」
 * @param b - 另一个
 * @returns 是否相同
 *
 * @internal
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, index) => sameJson(item, b[index]));
  if (isPlainObject(a) && isPlainObject(b)) return sameFields(a, b, () => false);
  return canonicalJson(a) === canonicalJson(b);
}

/** 两个对象的各个键是否都相同；`ignored` 的键取值不同也算相同，只在不同时才问它。 */
function sameFields(
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
  ignored: (key: string) => boolean
): boolean {
  return (
    Object.keys(a).every(key => sameJson(a[key], Object.hasOwn(b, key) ? b[key] : undefined) || ignored(key)) &&
    Object.keys(b).every(key => Object.hasOwn(a, key) || b[key] === undefined || ignored(key))
  );
}

/** 单元的记录位置。 */
const keyOfUnit = (unit: TeamChangeUnit): TeamRecordKey => ({
  namespace: unit.namespace,
  entity: unit.entity,
  entityId: unit.entityId
});

/**
 * 一组单元改到的记录（文本键）。
 *
 * @param units - 变更单元
 * @returns 文本键，不重复
 *
 * @public
 */
export const teamTouchedKeys = (units: readonly TeamChangeUnit[]): string[] => [
  ...new Set(units.map(unit => teamRecordKeyText(keyOfUnit(unit))))
];

/** 单元套不上手边的内容：历史不一致，不猜。 */
const notApplicable = (unit: TeamChangeUnit) =>
  new TeamCommitError('ancestry', '变更单元套不上共同起点的内容', {
    problem: 'unit_not_applicable',
    namespace: unit.namespace,
    entity: unit.entity,
    entityId: unit.entityId
  });

/** 正向应用一个单元：插入建记录，修改按补丁覆盖字段，删除去掉记录。 */
function forward(records: Map<string, TeamRecord>, unit: TeamChangeUnit): void {
  const key = keyOfUnit(unit);
  const text = teamRecordKeyText(key);
  const existing = records.get(text);
  if (unit.operation === 'insert') {
    if (existing) throw notApplicable(unit);
    records.set(text, { ...key, fields: { ...unit.patch } });
    return;
  }
  if (!existing) throw notApplicable(unit);
  if (unit.operation === 'delete') records.delete(text);
  else records.set(text, { ...key, fields: { ...existing.fields, ...unit.patch } });
}

/** 反向应用一个单元：插入撤成没有，修改按反向补丁恢复字段，删除按反向补丁恢复记录。 */
function revert(records: Map<string, TeamRecord>, unit: TeamChangeUnit): void {
  const key = keyOfUnit(unit);
  const text = teamRecordKeyText(key);
  const existing = records.get(text);
  if (unit.operation === 'delete') {
    if (existing) throw notApplicable(unit);
    records.set(text, { ...key, fields: { ...unit.inversePatch } });
    return;
  }
  if (!existing) throw notApplicable(unit);
  if (unit.operation === 'insert') records.delete(text);
  else records.set(text, { ...key, fields: { ...existing.fields, ...unit.inversePatch } });
}

/**
 * 按顺序正向应用一组单元（就地修改）。
 *
 * @param records - 内容（文本键 → 记录）
 * @param units - 单元，按提交与提交内的顺序
 * @throws {@link TeamCommitError} `ancestry`（`unit_not_applicable`）：插入已存在的记录、修改或删除不存在的记录
 *
 * @public
 */
export function applyTeamUnits(records: Map<string, TeamRecord>, units: readonly TeamChangeUnit[]): void {
  for (const unit of units) forward(records, unit);
}

/**
 * 按逆序反向应用一组单元（就地修改）：传入的顺序与正向相同，函数自己倒着撤。
 *
 * @param records - 内容（文本键 → 记录）
 * @param units - 单元，按正向的顺序
 * @throws {@link TeamCommitError} `ancestry`（`unit_not_applicable`）
 *
 * @public
 */
export function revertTeamUnits(records: Map<string, TeamRecord>, units: readonly TeamChangeUnit[]): void {
  for (const unit of [...units].reverse()) revert(records, unit);
}

/**
 * 三方合并的输入：共同起点、来源与目标三处的内容（只需含改到的记录），以及要比较的记录。
 *
 * @public
 */
export interface TeamMergeInput {
  readonly base: ReadonlyMap<string, TeamRecord>;
  readonly source: ReadonlyMap<string, TeamRecord>;
  readonly target: ReadonlyMap<string, TeamRecord>;
  /** 要比较的记录（文本键）：任一侧改到的记录 */
  readonly keys: readonly string[];
  readonly resolutions: readonly TeamResolution[];
  readonly system: TeamSystemField;
}

/**
 * 三方合并的结果：比较过的记录在合并之后的内容（不存在即删除）与没被选择覆盖的冲突。
 *
 * @public
 */
export interface TeamMergeOutput {
  readonly result: ReadonlyMap<string, TeamRecord>;
  readonly conflicts: readonly TeamConflict[];
}

/** 一次合并的上下文：冲突选择、收集到的冲突与用过的选择。 */
interface MergeContext {
  readonly resolutions: ReadonlyMap<string, TeamResolution>;
  readonly conflicts: TeamConflict[];
  readonly used: Set<string>;
  readonly system: TeamSystemField;
}

/** 同一位置在三方的取值。 */
interface Sides<T> {
  readonly base: T | undefined;
  readonly source: T | undefined;
  readonly target: T | undefined;
}

/** 两条记录（或都不存在）在业务字段上是否相同：系统字段不参与。 */
function sameTracked(a: TeamRecord | undefined, b: TeamRecord | undefined, system: TeamSystemField): boolean {
  if (!a || !b) return a === b;
  return sameFields(a.fields, b.fields, field => system(a, field));
}

/** 冲突的三处取值：不存在的一侧不出现在对象上。 */
function conflictOf(location: TeamConflictLocation, sides: Sides<unknown>): TeamConflict {
  return {
    ...location,
    ...(sides.base === undefined ? {} : { base: sides.base }),
    ...(sides.source === undefined ? {} : { source: sides.source }),
    ...(sides.target === undefined ? {} : { target: sides.target })
  };
}

/** 按冲突选择取值；没有选择时记下冲突、暂取目标一侧。 */
function resolve(location: TeamConflictLocation, sides: Sides<unknown>, context: MergeContext): unknown {
  const text = locationText(location);
  const selection = context.resolutions.get(text);
  if (!selection) {
    context.conflicts.push(conflictOf(location, sides));
    return sides.target;
  }
  context.used.add(text);
  if (selection.choice === 'source') return sides.source;
  if (selection.choice === 'target') return sides.target;
  return selection.value;
}

/** 整条记录的手动取值：字段对象，或 `null`（删除）。 */
function customRecord(key: TeamRecordKey, value: unknown): TeamRecord | undefined {
  if (value === null) return undefined;
  demandCommit(isPlainObject(value), 'invalid', '整条记录的手动取值必须是字段对象或 null', {
    problem: 'invalid_resolution',
    ...key
  });
  return { ...key, fields: { ...value } };
}

function mergeField(key: TeamRecordKey, field: string, sides: Sides<unknown>, context: MergeContext): unknown {
  const { base, source, target } = sides;
  if (sameJson(source, target) || sameJson(base, target)) return source;
  if (sameJson(base, source)) return target;
  return resolve({ ...key, field }, sides, context);
}

function mergeFields(key: TeamRecordKey, sides: Sides<TeamRecord>, context: MergeContext): TeamRecord {
  const base = sides.base?.fields ?? {};
  const source = sides.source?.fields ?? {};
  const target = sides.target?.fields ?? {};
  const fields: Record<string, unknown> = {};
  const names = [...new Set([...Object.keys(base), ...Object.keys(source), ...Object.keys(target)])].sort();
  for (const field of names) {
    const values = { base: base[field], source: source[field], target: target[field] };
    const value =
      context.system(key, field) ?
        sameJson(values.base, values.source) ? values.target
        : values.source
      : mergeField(key, field, values, context);
    if (value !== undefined) fields[field] = value;
  }
  return { ...key, fields };
}

function mergeRow(key: TeamRecordKey, sides: Sides<TeamRecord>, context: MergeContext): TeamRecord | undefined {
  const { base, source, target } = sides;
  // 来源完全没动这条记录（含系统字段）：取目标，不让来源一侧的旧簿记盖掉主干上的
  if (sameJson(base?.fields, source?.fields)) return target;
  if (sameTracked(source, target, context.system) || sameTracked(base, target, context.system)) return source;
  if (sameTracked(base, source, context.system)) return target;
  if (base && source && target) return mergeFields(key, sides, context);
  const recordSides = { base: base?.fields, source: source?.fields, target: target?.fields };
  const chosen = resolve({ ...key, field: null }, recordSides, context);
  const selection = context.resolutions.get(locationText({ ...key, field: null }));
  if (selection?.choice === 'custom') return customRecord(key, chosen);
  return chosen === undefined ? undefined : { ...key, fields: chosen as Record<string, unknown> };
}

/** 文本键还原成记录位置。 */
function keyOfText(text: string): TeamRecordKey {
  const [namespace, entity, entityId] = JSON.parse(text) as [string, string, string];
  return { namespace, entity, entityId };
}

/**
 * 三方字段级合并（Admin `mergeRecords()` 的平台版）。
 *
 * @param input - 见 {@link TeamMergeInput}
 * @returns 见 {@link TeamMergeOutput}
 * @throws {@link TeamCommitError} `invalid`：冲突选择重复（`duplicate_resolution`）、指向的位置不是冲突（`unused_resolution`）、
 *   手动取值缺失或形状不对（`invalid_resolution`）
 *
 * @public
 */
export function mergeTeamRecords(input: TeamMergeInput): TeamMergeOutput {
  const resolutions = new Map(input.resolutions.map(resolution => [locationText(resolution), resolution]));
  demandCommit(resolutions.size === input.resolutions.length, 'invalid', '冲突选择重复', {
    problem: 'duplicate_resolution'
  });
  for (const resolution of input.resolutions)
    demandCommit(resolution.choice !== 'custom' || Object.hasOwn(resolution, 'value'), 'invalid', '手动填写缺少取值', {
      problem: 'invalid_resolution',
      ...resolution
    });
  const context: MergeContext = { resolutions, conflicts: [], used: new Set(), system: input.system };
  const result = new Map<string, TeamRecord>();
  for (const text of [...new Set(input.keys)].sort()) {
    const sides = { base: input.base.get(text), source: input.source.get(text), target: input.target.get(text) };
    const merged = mergeRow(keyOfText(text), sides, context);
    if (merged) result.set(text, merged);
  }
  const unused = input.resolutions.find(resolution => !context.used.has(locationText(resolution)));
  if (unused)
    throw new TeamCommitError('invalid', '冲突选择指向的位置不是冲突，请按当前候选重新选择', {
      problem: 'unused_resolution',
      namespace: unused.namespace,
      entity: unused.entity,
      entityId: unused.entityId,
      field: unused.field
    });
  return { result, conflicts: context.conflicts };
}

/**
 * 合并结果相对目标头的增量：插入、修改（前后两版）与删除，按文本键排序。
 *
 * @public
 */
export interface TeamRecordDelta {
  readonly inserts: readonly TeamRecord[];
  readonly updates: readonly { readonly before: TeamRecord; readonly after: TeamRecord }[];
  readonly deletes: readonly TeamRecord[];
}

/**
 * 算合并结果相对目标头的增量。
 *
 * @param target - 目标头的内容（至少含 `keys` 里的记录）
 * @param result - 合并结果（`keys` 里的记录；不在即删除）
 * @param keys - 比较的记录
 * @returns 增量
 *
 * @public
 */
export function teamDeltaOf(
  target: ReadonlyMap<string, TeamRecord>,
  result: ReadonlyMap<string, TeamRecord>,
  keys: readonly string[]
): TeamRecordDelta {
  const inserts: TeamRecord[] = [];
  const updates: { before: TeamRecord; after: TeamRecord }[] = [];
  const deletes: TeamRecord[] = [];
  for (const text of [...new Set(keys)].sort()) {
    const before = target.get(text);
    const after = result.get(text);
    if (!before && after) inserts.push(after);
    if (before && !after) deletes.push(before);
    if (before && after && !sameJson(before.fields, after.fields)) updates.push({ before, after });
  }
  return { inserts, updates, deletes };
}

/**
 * 增量的摘要：新增、修改与删除的记录数。
 *
 * @param delta - 增量
 * @returns 摘要
 *
 * @public
 */
export const teamSummaryOf = (delta: TeamRecordDelta): TeamCandidateSummary => ({
  inserted: delta.inserts.length,
  updated: delta.updates.length,
  deleted: delta.deletes.length
});

/** 修改的正反补丁：只含变了的字段；结果里不存在的字段写成 `null`。 */
function patchesOf(before: TeamRecord, after: TeamRecord) {
  const patch: Record<string, unknown> = {};
  const inversePatch: Record<string, unknown> = {};
  const names = [...new Set([...Object.keys(before.fields), ...Object.keys(after.fields)])].sort();
  for (const field of names.filter(name => !sameJson(before.fields[name], after.fields[name]))) {
    patch[field] = after.fields[field] ?? null;
    inversePatch[field] = before.fields[field] ?? null;
  }
  return { patch, inversePatch };
}

/** 一条增量写成的单元内容（不含单元 ID）。 */
type UnitContent = Omit<TeamChangeUnit, 'unitId' | 'transactionId' | 'origin'>;

/** 增量写成单元内容，按文本键排序。 */
function unitContents(delta: TeamRecordDelta): UnitContent[] {
  const contents: [string, UnitContent][] = [
    ...delta.inserts.map((after): [string, UnitContent] => [
      teamRecordKeyText(after),
      { ...keyOf(after), operation: 'insert', patch: { ...after.fields }, inversePatch: null }
    ]),
    ...delta.updates.map(({ before, after }): [string, UnitContent] => [
      teamRecordKeyText(after),
      { ...keyOf(after), operation: 'update', ...patchesOf(before, after) }
    ]),
    ...delta.deletes.map((before): [string, UnitContent] => [
      teamRecordKeyText(before),
      { ...keyOf(before), operation: 'delete', patch: null, inversePatch: { ...before.fields } }
    ])
  ];
  return contents
    .sort(([a], [b]) =>
      a < b ? -1
      : a > b ? 1
      : 0
    )
    .map(([, content]) => content);
}

const keyOf = (record: TeamRecordKey): TeamRecordKey => ({
  namespace: record.namespace,
  entity: record.entity,
  entityId: record.entityId
});

/**
 * 把增量写成合并提交的单元：每条记录一个单元，同属一个事务。给了 `order`（记录的文本键，按任务分支上第一次写下的先后，Admin
 * ADMIN-US-290 阶段 C 的平台后续 P5）时按它排，设备逐个单元落库与撤回时先写被引用的记录、倒着撤，不撞外键；不在 `order` 里的排在后面，
 * 按记录排序。不给时全按记录排序。
 *
 * @param delta - 增量
 * @param newId - 生成单元与事务 ID（服务端用 `crypto.randomUUID`）
 * @param order - 记录的文本键（{@link teamRecordKeyText}）按写下的先后
 * @returns 单元
 *
 * @public
 */
export function teamUnitsOf(
  delta: TeamRecordDelta,
  newId: () => string,
  order: readonly string[] = []
): TeamChangeUnit[] {
  const rank = new Map(order.map((key, index) => [key, index]));
  const place = (content: UnitContent) => rank.get(teamRecordKeyText(content)) ?? order.length;
  const contents = unitContents(delta).sort((a, b) => place(a) - place(b));
  const transactionId = contents.length > 1 ? newId() : null;
  return contents.map(content => ({ ...content, unitId: newId(), transactionId, origin: 'local' }));
}

/**
 * 增量的摘要指纹：单元内容（不含单元与事务 ID）规范化之后的 SHA-256。同一份结果总得到同一个指纹。
 *
 * @param delta - 增量
 * @returns 64 位十六进制
 *
 * @public
 */
export async function teamDigestOf(delta: TeamRecordDelta): Promise<string> {
  const text = canonicalJson(unitContents(delta));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
