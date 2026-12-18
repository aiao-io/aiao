/**
 * @fileoverview schema 清单驱动的检查（US-322）：清单的形状校验，以及按清单检查合并结果（必填、唯一、引用、取值）。
 *
 * @remarks
 * 检查只认清单，不认任何业务实体名：清单列出「仅经 PR」的实体与它们的字段规则，服务端在生成候选、合并与登记新 schema 版本时
 * 按它检查。合并时只查改到的记录（成本与改动有关，与共享数据的量无关），唯一与引用经 {@link TeamRecordLookup} 查合并结果的视图；
 * 登记新版本时查全部共享数据（{@link teamRecordLookupOf}）。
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
  /** 某实体里某字段取这些值之一的记录 */
  byField(
    entity: Pick<TeamRecordKey, 'namespace' | 'entity'>,
    field: string,
    values: readonly unknown[]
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

const fieldKeys = ['name', 'required', 'unique', 'references', 'values'];
const entityKeys = ['namespace', 'entity', 'fields', 'systemFields'];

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
 * 校验 schema 清单的形状：版本是正整数；实体不重复；字段名不重复；引用指向清单里的实体。
 *
 * @param manifest - `JSON.parse` 之后的清单
 * @throws {@link TeamCommitError} `invalid`（`invalid_schema`，`details.path` 指明位置）
 *
 * @public
 */
export function assertTeamSchema(manifest: unknown): asserts manifest is TeamSchemaManifest {
  demandSchema(
    isPlainObject(manifest) && Object.keys(manifest).every(key => ['version', 'entities'].includes(key)),
    '$'
  );
  demandSchema(Number.isSafeInteger(manifest['version']) && (manifest['version'] as number) >= 1, '$.version');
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

/** 字段的取值是不是「空」：不存在、`null` 或空串。 */
const isEmpty = (value: unknown) => value === undefined || value === null || value === '';

/** 一条发现。 */
const finding = (key: TeamRecordKey, problem: TeamCheckFinding['problem'], field: string | null): TeamCheckFinding => ({
  namespace: key.namespace,
  entity: key.entity,
  entityId: key.entityId,
  problem,
  field
});

/** 不查库就能判的几项：实体、字段、必填与取值。 */
function localFindings(record: TeamRecord, entity: TeamSchemaEntity | undefined): TeamCheckFinding[] {
  if (!entity) return [finding(record, 'unknown_entity', null)];
  const system = new Set(entity.systemFields ?? teamSystemFields);
  const declared = new Map(entity.fields.map(field => [field.name, field]));
  const found: TeamCheckFinding[] = Object.keys(record.fields)
    .filter(name => !system.has(name) && !declared.has(name))
    .map(name => finding(record, 'unknown_field', name));
  for (const field of entity.fields) {
    const value = record.fields[field.name];
    if (field.required && isEmpty(value)) found.push(finding(record, 'required', field.name));
    const allowed = field.values?.map(canonicalJson);
    if (allowed && !isEmpty(value) && !allowed.includes(canonicalJson(value)))
      found.push(finding(record, 'value', field.name));
  }
  return found;
}

/** 唯一字段：同实体的另一条记录（合并结果的视图）取了相同的值。 */
async function uniqueFindings(
  records: readonly TeamRecord[],
  entity: TeamSchemaEntity,
  field: TeamSchemaField,
  lookup: TeamRecordLookup
): Promise<TeamCheckFinding[]> {
  const owners = records.filter(record => !isEmpty(record.fields[field.name]));
  if (owners.length === 0) return [];
  const matches = await lookup.byField(
    entity,
    field.name,
    owners.map(record => record.fields[field.name])
  );
  const holders = new Map<string, Set<string>>();
  for (const match of matches) {
    const value = canonicalJson(match.fields[field.name]);
    holders.set(value, (holders.get(value) ?? new Set()).add(teamRecordKeyText(match)));
  }
  return owners
    .filter(record => {
      const others = holders.get(canonicalJson(record.fields[field.name])) ?? new Set<string>();
      return [...others].some(text => text !== teamRecordKeyText(record));
    })
    .map(record => finding(record, 'unique', field.name));
}

/** 引用字段：非空取值必须是目标实体里（合并结果的视图）一条记录的主键。 */
async function referenceFindings(
  records: readonly TeamRecord[],
  field: TeamSchemaField,
  lookup: TeamRecordLookup
): Promise<TeamCheckFinding[]> {
  const target = field.references;
  if (!target) return [];
  const owners = records.filter(record => !isEmpty(record.fields[field.name]));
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
  const found = changed.flatMap(record => localFindings(record, entities.get(`${record.namespace}.${record.entity}`)));
  for (const entity of schema.entities) {
    const records = changed.filter(record => record.namespace === entity.namespace && record.entity === entity.entity);
    if (records.length === 0) continue;
    for (const field of entity.fields) {
      if (field.unique) found.push(...(await uniqueFindings(records, entity, field, lookup)));
      found.push(...(await referenceFindings(records, field, lookup)));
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
    byField: async (entity, field, values) => {
      const wanted = new Set(values.map(canonicalJson));
      return all.filter(
        record =>
          record.namespace === entity.namespace &&
          record.entity === entity.entity &&
          Object.hasOwn(record.fields, field) &&
          wanted.has(canonicalJson(record.fields[field]))
      );
    },
    get: async keys => keys.flatMap(key => byKey.get(teamRecordKeyText(key)) ?? [])
  };
}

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
    total: findings.length,
    violations: findings.slice(0, 100)
  });
}
