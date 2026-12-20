/**
 * @fileoverview schema 清单驱动的检查（US-322、US-340）：清单的形状校验，以及按清单检查合并结果（必填、唯一、引用、取值集合，
 * 以及取值类型、文本格式、范围与步长）。
 *
 * @remarks
 * 检查只认清单，不认任何业务实体名：清单列出「仅经 PR」的实体与它们的字段规则，服务端在生成候选、合并与登记新 schema 版本时
 * 按它检查。合并时只查改到的记录（成本与改动有关，与共享数据的量无关），唯一与引用经 {@link TeamRecordLookup} 查合并结果的视图；
 * 登记新版本时查全部共享数据（{@link teamRecordLookupOf}）。
 *
 * 取值规则（US-340）与 Admin 协作包的检查同一口径：类型、格式与步长的判定同 `@aiao/rx` 的 `validateFieldValue()`，日期与布尔先按
 * 落库形态解读（SQLite 系后端把布尔写成 0 / 1）；声明了类型的唯一字段按规范化之后的取值比较（{@link teamUniqueValueOf}）。
 * 本模块是纯函数，客户端与服务端（Node、Edge Function）共用，不导入 `@aiao/rx`。
 */
import { demandCommit, TeamCommitError } from './commit-protocol.js';
import {
  teamSystemFields,
  type TeamCheckFinding,
  type TeamRecordKey,
  type TeamSchemaEntity,
  type TeamSchemaField,
  type TeamSchemaManifest
} from './pull-protocol.js';
import { canonicalJson, teamRecordKeyText, type TeamRecord } from './pull-records.js';

/**
 * 合并结果的视图：唯一与引用检查经它查「合并之后」的共享数据。
 *
 * @public
 */
export interface TeamRecordLookup {
  /**
   * 某实体里某字段取这些值之一的记录。给了取值类型（US-340）时按规范化之后的取值比较（{@link teamUniqueValueOf}：布尔的 0 / 1 与
   * false / true 相同，有确定时刻的日期文本按时刻）；不给时按原值的规范化 JSON 比较
   */
  byField(
    entity: Pick<TeamRecordKey, 'namespace' | 'entity'>,
    field: string,
    values: readonly unknown[],
    type?: TeamSchemaField['type']
  ): Promise<readonly TeamRecord[]>;
  /** 按位置读记录；不存在的不出现在结果里 */
  get(keys: readonly TeamRecordKey[]): Promise<readonly TeamRecord[]>;
}

/** 命名空间、实体与字段名：字母开头的字母、数字与下划线。 */
const identifierPattern = /^[A-Za-z][A-Za-z0-9_]{0,127}$/;
const isIdentifier = (value: unknown): value is string => typeof value === 'string' && identifierPattern.test(value);
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isScalar = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value);

/** 清单不合规。 */
const invalidSchema = (path: string) =>
  new TeamCommitError('invalid', 'schema 清单不合规', { problem: 'invalid_schema', path });

function demandSchema(condition: boolean, path: string): asserts condition {
  if (!condition) throw invalidSchema(path);
}

const fieldKeys = ['name', 'required', 'unique', 'references', 'values', 'type', 'format', 'min', 'max', 'step'];
const entityKeys = ['namespace', 'entity', 'fields', 'systemFields'];

/** 字段的取值类型与文本格式（US-340）。 */
type FieldType = NonNullable<TeamSchemaField['type']>;
type FieldFormat = NonNullable<TeamSchemaField['format']>;
const fieldTypes: readonly string[] = ['string', 'number', 'integer', 'boolean', 'date'];
const fieldFormats: readonly string[] = ['email', 'url', 'phone', 'uuid'];
const numericTypes: readonly string[] = ['number', 'integer'];

/** 取值规则（US-340）：类型是已知的一种；格式只配 `string`；上下界与步长只配数值类型，是有限数，下界不大于上界，步长大于 0。 */
function assertValueRules(field: Record<string, unknown>, path: string): void {
  const { type, format, min, max, step } = field;
  demandSchema(type === undefined || (typeof type === 'string' && fieldTypes.includes(type)), `${path}.type`);
  demandSchema(
    format === undefined || (type === 'string' && typeof format === 'string' && fieldFormats.includes(format)),
    `${path}.format`
  );
  const numeric = typeof type === 'string' && numericTypes.includes(type);
  for (const [name, bound] of [
    ['min', min],
    ['max', max],
    ['step', step]
  ] as const)
    demandSchema(bound === undefined || (numeric && Number.isFinite(bound)), `${path}.${name}`);
  demandSchema(typeof min !== 'number' || typeof max !== 'number' || min <= max, `${path}.max`);
  demandSchema(typeof step !== 'number' || step > 0, `${path}.step`);
}

function assertField(field: unknown, path: string): void {
  demandSchema(isPlainObject(field) && Object.keys(field).every(key => fieldKeys.includes(key)), path);
  demandSchema(isIdentifier(field['name']), `${path}.name`);
  for (const flag of ['required', 'unique'])
    demandSchema(field[flag] === undefined || typeof field[flag] === 'boolean', `${path}.${flag}`);
  const references = field['references'];
  demandSchema(
    references === undefined ||
      (isPlainObject(references) && isIdentifier(references['namespace']) && isIdentifier(references['entity'])),
    `${path}.references`
  );
  const values = field['values'];
  demandSchema(
    values === undefined || (Array.isArray(values) && values.length > 0 && values.every(isScalar)),
    `${path}.values`
  );
  assertValueRules(field, path);
}

function assertEntity(entity: unknown, path: string): void {
  demandSchema(isPlainObject(entity) && Object.keys(entity).every(key => entityKeys.includes(key)), path);
  demandSchema(isIdentifier(entity['namespace']) && isIdentifier(entity['entity']), `${path}.entity`);
  const fields = entity['fields'];
  demandSchema(Array.isArray(fields), `${path}.fields`);
  fields.forEach((field, index) => assertField(field, `${path}.fields[${index}]`));
  const names = fields.map(field => (field as TeamSchemaField).name);
  demandSchema(new Set(names).size === names.length, `${path}.fields`);
  const system = entity['systemFields'];
  demandSchema(system === undefined || (Array.isArray(system) && system.every(isIdentifier)), `${path}.systemFields`);
}

/**
 * 校验 schema 清单的形状：版本是正整数；实体不重复；字段名不重复；引用指向清单里的实体；取值规则（US-340）配得对：类型是已知的
 * 一种，格式只配 `string`，上下界与步长只配 `number` / `integer`（有限数，下界不大于上界，步长大于 0）；`blankText` 不设或是
 * `'value'` / `'empty'`。
 *
 * @param manifest - `JSON.parse` 之后的清单
 * @throws {@link TeamCommitError} `invalid`（`invalid_schema`，`details.path` 指明位置）
 *
 * @public
 */
export function assertTeamSchema(manifest: unknown): asserts manifest is TeamSchemaManifest {
  demandSchema(
    isPlainObject(manifest) &&
      Object.keys(manifest).every(key => ['version', 'entities', 'blankText'].includes(key)),
    '$'
  );
  demandSchema(Number.isSafeInteger(manifest['version']) && (manifest['version'] as number) >= 1, '$.version');
  demandSchema(
    manifest['blankText'] === undefined || manifest['blankText'] === 'value' || manifest['blankText'] === 'empty',
    '$.blankText'
  );
  const entities = manifest['entities'];
  demandSchema(Array.isArray(entities), '$.entities');
  entities.forEach((entity, index) => assertEntity(entity, `$.entities[${index}]`));
  const known = new Set((entities as TeamSchemaEntity[]).map(entity => `${entity.namespace}.${entity.entity}`));
  demandSchema(known.size === entities.length, '$.entities');
  for (const entity of entities as TeamSchemaEntity[])
    for (const field of entity.fields)
      demandSchema(
        field.references === undefined || known.has(`${field.references.namespace}.${field.references.entity}`),
        `$.entities.${entity.entity}.${field.name}.references`
      );
}

/**
 * 按清单认出系统字段：清单里的实体按它自己的 `systemFields`（缺省 {@link teamSystemFields}），清单外的实体按缺省。
 *
 * @param schema - 清单
 * @returns 判定函数
 *
 * @public
 */
export function teamSystemFieldsOf(schema: TeamSchemaManifest): (key: TeamRecordKey, field: string) => boolean {
  const byEntity = new Map(
    schema.entities.map(entity => [
      `${entity.namespace}.${entity.entity}`,
      new Set(entity.systemFields ?? teamSystemFields)
    ])
  );
  const fallback = new Set(teamSystemFields);
  return (key, field) => (byEntity.get(`${key.namespace}.${key.entity}`) ?? fallback).has(field);
}

/** 字段的取值是不是「空」的判定。 */
type EmptyTest = (value: unknown) => boolean;
/** 缺省的空：不存在、`null` 或空串。 */
const isEmpty: EmptyTest = value => value === undefined || value === null || value === '';
/** `blankText: 'empty'` 的空：另加只含空白的文本（`trim()` 之后为空串）。 */
const isEmptyOrBlank: EmptyTest = value => isEmpty(value) || (typeof value === 'string' && value.trim() === '');
/** 清单的空的口径（{@link TeamSchemaManifest.blankText}）。 */
const emptyTestOf = (schema: TeamSchemaManifest): EmptyTest =>
  schema.blankText === 'empty' ? isEmptyOrBlank : isEmpty;

/** 一条发现。 */
const finding = (key: TeamRecordKey, problem: TeamCheckFinding['problem'], field: string | null): TeamCheckFinding => ({
  namespace: key.namespace,
  entity: key.entity,
  entityId: key.entityId,
  problem,
  field
});

/**
 * 日期文本解读成的时刻（毫秒）：以 `YYYY-MM-DD` 开头、能解析、日历上存在（`2026-02-30` 不算）；不是即 `null`。
 * 与 Admin 协作包的 `decodeDate()` 相同。
 */
function instantOf(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const day = value.slice(0, 10);
  const midnight = new Date(`${day}T00:00:00.000Z`);
  return Number.isFinite(midnight.valueOf()) && midnight.toISOString().slice(0, 10) === day ? time : null;
}

/** 取值类型的判定（US-340）：`boolean` 也收 SQLite 系后端落库的 0 / 1。 */
const typeMatches: Readonly<Record<FieldType, (value: unknown) => boolean>> = {
  string: value => typeof value === 'string',
  number: value => typeof value === 'number' && Number.isFinite(value),
  integer: value => typeof value === 'number' && Number.isInteger(value),
  boolean: value => typeof value === 'boolean' || value === 0 || value === 1,
  date: value => instantOf(value) !== null
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 文本格式的判定（US-340），与 `@aiao/rx` 的字段取值校验相同。 */
const formatMatches: Readonly<Record<FieldFormat, (text: string) => boolean>> = {
  // 邮箱：没有空白、恰好一个 @、本地部分非空、域名部分含 .
  email: text => {
    const parts = text.split('@');
    return !/\s/.test(text) && parts.length === 2 && parts[0].length > 0 && parts[1].includes('.');
  },
  url: text => URL.canParse(text),
  // 电话：可选 + 前缀，其余只有数字、空格、括号与连字符，3～32 位
  phone: text => text.length >= 3 && text.length <= 32 && /^\+?[\d ()-]+$/.test(text),
  uuid: text => uuidPattern.test(text)
};

/** 步长对齐的容差因子：与 `@aiao/rx` 的 `isOnStep()` 相同（浮点除法的误差按商的量级放大 `EPSILON`）。 */
const stepTolerance = 8;

/** 数值在上下界之内，且落在以 `min`（缺省 0）为起点、`step` 为步长的刻度上。 */
function inRange(field: TeamSchemaField, value: number): boolean {
  if (field.min !== undefined && value < field.min) return false;
  if (field.max !== undefined && value > field.max) return false;
  if (field.step === undefined) return true;
  const quotient = (value - (field.min ?? 0)) / field.step;
  return Math.abs(quotient - Math.round(quotient)) <= Number.EPSILON * Math.max(1, Math.abs(quotient)) * stepTolerance;
}

/**
 * 有确定时刻的日期文本：只有日期（按 UTC 零点），或带 `Z` / `±HH:mm` 的日期时间。不带时区的日期时间各环境按本地时间解读，
 * 同一段文本在客户端与服务端可能是不同时刻，不在其中。
 */
const zonedDatePattern = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** 有确定时刻的日期文本解读成的时刻；别的取值为 `null`。 */
const zonedInstantOf = (value: unknown): number | null =>
  typeof value === 'string' && zonedDatePattern.test(value) ? instantOf(value) : null;

/**
 * 唯一性比较用的取值（US-340）：声明了 `boolean` 的字段把 0 / 1 归为 false / true；声明了 `date` 的字段把有确定时刻的日期文本
 * 归为同一时刻的 `toISOString()` 形态；其余取值与不带类型的字段原样。与 Admin 协作包的 `uniqueValue()` 同一规则。
 *
 * @param type - 字段的取值类型
 * @param value - 落库形态的取值
 * @returns 规范化之后的取值
 *
 * @internal
 */
export function teamUniqueValueOf(type: TeamSchemaField['type'], value: unknown): unknown {
  if (type === 'boolean' && (value === 0 || value === 1)) return value === 1;
  const instant = type === 'date' ? zonedInstantOf(value) : null;
  return instant === null ? value : new Date(instant).toISOString();
}

/** 唯一性比较用的文本键：{@link teamUniqueValueOf} 的规范化 JSON。 */
const uniqueKeyOf = (type: TeamSchemaField['type'], value: unknown) => canonicalJson(teamUniqueValueOf(type, value));

/** 一个非空取值违反的第一条取值规则：类型 → 取值集合（按 {@link teamUniqueValueOf} 规范化之后比较）→ 格式 → 范围；都满足为 `null`。 */
function valueProblem(field: TeamSchemaField, value: unknown): TeamCheckFinding['problem'] | null {
  if (field.type !== undefined && !typeMatches[field.type](value)) return 'type';
  // 取值集合与唯一同一套规范化：布尔字段的 1 当 true，日期字段按时刻；不带类型的字段按原值
  const allowed = field.values?.map(item => uniqueKeyOf(field.type, item));
  if (allowed && !allowed.includes(uniqueKeyOf(field.type, value))) return 'value';
  if (field.format !== undefined && !formatMatches[field.format](String(value))) return 'format';
  return typeof value === 'number' && !inRange(field, value) ? 'range' : null;
}

/** 不查库就能判的几项：实体、字段、必填与取值规则。 */
function localFindings(record: TeamRecord, entity: TeamSchemaEntity | undefined, empty: EmptyTest): TeamCheckFinding[] {
  if (!entity) return [finding(record, 'unknown_entity', null)];
  const system = new Set(entity.systemFields ?? teamSystemFields);
  const declared = new Map(entity.fields.map(field => [field.name, field]));
  const found: TeamCheckFinding[] = Object.keys(record.fields)
    .filter(name => !system.has(name) && !declared.has(name))
    .map(name => finding(record, 'unknown_field', name));
  for (const field of entity.fields) {
    const value = record.fields[field.name];
    if (field.required && empty(value)) found.push(finding(record, 'required', field.name));
    const problem = empty(value) ? null : valueProblem(field, value);
    if (problem) found.push(finding(record, problem, field.name));
  }
  return found;
}

/** 一天的毫秒数。 */
const dayMs = 86_400_000;

/**
 * 按类型查同值时存储要查的原值与日期前缀（US-340，PostgreSQL 存储用）：布尔把 0 / 1 与 false / true 都列上；有确定时刻的日期文本
 * 另给它 UTC 日期前后各一天的三个日期前缀（任何时区写法的本地日期都在其中），存储按前缀取出候选，再按 {@link teamUniqueValueOf} 筛。
 *
 * @param type - 字段的取值类型
 * @param values - 要找的取值
 * @returns 按包含查的原值与按前缀查的日期（`YYYY-MM-DD`，升序不重复）
 *
 * @internal
 */
export function teamUniqueProbesOf(
  type: TeamSchemaField['type'],
  values: readonly unknown[]
): { readonly values: readonly unknown[]; readonly days: readonly string[] } {
  if (type === 'boolean')
    return {
      values: values.flatMap(value => {
        const normalized = teamUniqueValueOf(type, value);
        return typeof normalized === 'boolean' ? [normalized, Number(normalized)] : [value];
      }),
      days: []
    };
  const instants = type === 'date' ? values.flatMap(value => zonedInstantOf(value) ?? []) : [];
  const days = instants.flatMap(instant =>
    [instant - dayMs, instant, instant + dayMs].map(time => new Date(time).toISOString().slice(0, 10))
  );
  return { values, days: [...new Set(days)].sort() };
}

/** 唯一字段：同实体的另一条记录（合并结果的视图）取了相同的值；声明了类型的按规范化之后的取值比较（US-340）。 */
async function uniqueFindings(
  records: readonly TeamRecord[],
  entity: TeamSchemaEntity,
  field: TeamSchemaField,
  lookup: TeamRecordLookup,
  empty: EmptyTest
): Promise<TeamCheckFinding[]> {
  const owners = records.filter(record => !empty(record.fields[field.name]));
  if (owners.length === 0) return [];
  const values = owners.map(record => record.fields[field.name]);
  const matches = await lookup.byField(entity, field.name, values, field.type);
  const keyOf = (record: TeamRecord) => uniqueKeyOf(field.type, record.fields[field.name]);
  const holders = new Map<string, Set<string>>();
  for (const match of matches) {
    const value = keyOf(match);
    holders.set(value, (holders.get(value) ?? new Set()).add(teamRecordKeyText(match)));
  }
  return owners
    .filter(record => {
      const others = holders.get(keyOf(record)) ?? new Set<string>();
      return [...others].some(text => text !== teamRecordKeyText(record));
    })
    .map(record => finding(record, 'unique', field.name));
}

/** 引用字段：非空取值必须是目标实体里（合并结果的视图）一条记录的主键。 */
async function referenceFindings(
  records: readonly TeamRecord[],
  field: TeamSchemaField,
  lookup: TeamRecordLookup,
  empty: EmptyTest
): Promise<TeamCheckFinding[]> {
  const target = field.references;
  if (!target) return [];
  const owners = records.filter(record => !empty(record.fields[field.name]));
  const ids = owners.map(record => record.fields[field.name]).filter(value => typeof value === 'string');
  const found = await lookup.get([...new Set(ids)].map(entityId => ({ ...target, entityId })));
  const present = new Set(found.map(record => record.entityId));
  return owners
    .filter(record => {
      const value = record.fields[field.name];
      return typeof value !== 'string' || !present.has(value);
    })
    .map(record => finding(record, 'reference', field.name));
}

/** 删掉的记录仍被（合并结果里的）记录引用。 */
async function danglingFindings(
  schema: TeamSchemaManifest,
  deleted: readonly TeamRecordKey[],
  lookup: TeamRecordLookup
): Promise<TeamCheckFinding[]> {
  const found: TeamCheckFinding[] = [];
  for (const entity of schema.entities)
    for (const field of entity.fields.filter(item => item.references !== undefined)) {
      const target = field.references as { namespace: string; entity: string };
      const ids = deleted
        .filter(key => key.namespace === target.namespace && key.entity === target.entity)
        .map(key => key.entityId);
      if (ids.length === 0) continue;
      const holders = await lookup.byField(entity, field.name, ids);
      found.push(...holders.map(holder => finding(holder, 'reference', field.name)));
    }
  return found;
}

/** 发现按记录、字段与问题排序，不重复。 */
function ordered(findings: readonly TeamCheckFinding[]): TeamCheckFinding[] {
  const unique = new Map(
    findings.map(item => [JSON.stringify([teamRecordKeyText(item), item.field ?? '', item.problem]), item])
  );
  return [...unique.entries()]
    .sort(([a], [b]) =>
      a < b ? -1
      : a > b ? 1
      : 0
    )
    .map(([, item]) => item);
}

/**
 * 按清单检查合并结果。
 *
 * @param schema - 清单
 * @param changed - 合并结果里新增或修改的记录（登记新 schema 版本时是全部共享数据）
 * @param deleted - 合并删掉的记录
 * @param lookup - 合并结果的视图（唯一与引用经它查）
 * @returns 发现，按记录、字段与问题排序；为空即通过
 *
 * @public
 */
export async function checkTeamRecords(
  schema: TeamSchemaManifest,
  changed: readonly TeamRecord[],
  deleted: readonly TeamRecordKey[],
  lookup: TeamRecordLookup
): Promise<TeamCheckFinding[]> {
  const entities = new Map(schema.entities.map(entity => [`${entity.namespace}.${entity.entity}`, entity]));
  const empty = emptyTestOf(schema);
  const found = changed.flatMap(record =>
    localFindings(record, entities.get(`${record.namespace}.${record.entity}`), empty)
  );
  for (const entity of schema.entities) {
    const records = changed.filter(record => record.namespace === entity.namespace && record.entity === entity.entity);
    if (records.length === 0) continue;
    for (const field of entity.fields) {
      if (field.unique) found.push(...(await uniqueFindings(records, entity, field, lookup, empty)));
      found.push(...(await referenceFindings(records, field, lookup, empty)));
    }
  }
  found.push(...(await danglingFindings(schema, deleted, lookup)));
  return ordered(found);
}

/**
 * 一组记录在内存里的视图（登记新 schema 版本时查全部共享数据用）。
 *
 * @param records - 记录
 * @returns 视图
 *
 * @public
 */
export function teamRecordLookupOf(records: Iterable<TeamRecord>): TeamRecordLookup {
  const all = [...records];
  const byKey = new Map(all.map(record => [teamRecordKeyText(record), record]));
  return {
    byField: async (entity, field, values, type) => {
      const wanted = new Set(values.map(value => uniqueKeyOf(type, value)));
      return all.filter(
        record =>
          record.namespace === entity.namespace &&
          record.entity === entity.entity &&
          Object.hasOwn(record.fields, field) &&
          wanted.has(uniqueKeyOf(type, record.fields[field]))
      );
    },
    get: async keys => keys.flatMap(key => byKey.get(teamRecordKeyText(key)) ?? [])
  };
}

/** 报告里至多列出的发现条数。 */
const violationLimit = 100;

/**
 * 发现的报告形状：总数与前 100 条（登记被拒时的 `details` 与预演的结果共用，US-340）。
 *
 * @param findings - 发现
 * @returns 总数与至多 100 条发现
 */
export const teamViolationsOf = (findings: readonly TeamCheckFinding[]) => ({
  total: findings.length,
  violations: findings.slice(0, violationLimit)
});

/**
 * 发现必须为空，否则拒绝并列出不合法的记录（至多 100 条，`details.total` 是总数）。
 *
 * @param findings - 发现
 * @param message - 说明
 * @throws {@link TeamCommitError} `invalid`（`schema_violations`）
 */
export function demandNoFindings(findings: readonly TeamCheckFinding[], message: string): void {
  demandCommit(findings.length === 0, 'invalid', message, {
    problem: 'schema_violations',
    ...teamViolationsOf(findings)
  });
}
