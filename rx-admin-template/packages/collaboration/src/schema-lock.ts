/**
 * 数据模式清单的指纹表与门禁（ADMIN-US-246）：`schema/collaboration-schema.lock.json` 只追加，每个编号记清单内容的指纹，以及
 * 工作台实体与各实体记录字段的取值类型（不记约束）。
 *
 * @remarks
 * 本轮支持的数据模式变更只有两类：新增工作台实体；收紧已有字段的约束（必填、唯一、枚举取值等，由部署演练判定存量数据满不满足）。
 * 相对指纹表里最高的那个编号，少了实体（含移出注册清单、换命名空间）、已有实体少了或多了字段、字段的取值类型变了，都由这里判为
 * 本轮不支持：新清单里没有的实体与字段会让主干上已有的记录全部成为结构违规，平台也不会给已有的表自动加列。内容变了而编号没提高
 * 同样判为失败，客户端因此可以只按编号比较应用与工作台的数据模式。
 *
 * 纯函数（指纹用 WebCrypto 的 SHA-256，浏览器与 Node 都有）：清单的生成命令（产品根 `scripts/schema-manifest.mjs`）与三端的
 * 一致性用例都用它，消息是写给二次开发者的英文。
 */
import type { SchemaManifest } from './model.js';
import { canonical } from './records.js';
import { schemaModel } from './schema.js';

/** 指纹表里一个编号的一行。 */
export interface SchemaLockEntry {
  readonly schemaVersion: number;
  /** 清单内容（`entities`，不含编号；键的顺序不影响）的 SHA-256：`sha256:<十六进制>` */
  readonly fingerprint: string;
  /**
   * 工作台实体（`<命名空间>/<实体名>`，按清单顺序）→ 记录字段 → 取值类型；单值关联记作 `<外键取值类型> -> <命名空间>/<实体名>`。
   * 不记约束（必填、唯一、枚举取值等），只改约束因此不改这一项。
   */
  readonly entities: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/** 指纹表：按编号严格递增，只追加。 */
export interface SchemaLock {
  readonly versions: readonly SchemaLockEntry[];
}

/** 清单的生成结果（{@link planSchemaGeneration}）。 */
export type SchemaGenerationPlan =
  /** 这个编号已登记且内容相同：写出清单，指纹表不变 */
  | { readonly kind: 'current'; readonly manifest: SchemaManifest }
  /** 新编号：写出清单，指纹表追加一行 */
  | { readonly kind: 'append'; readonly manifest: SchemaManifest; readonly lock: SchemaLock }
  /** 不写出清单，指纹表不追加 */
  | { readonly kind: 'rejected'; readonly problems: readonly string[] };

/** 本轮不支持的变更附在每一行之后的说明。 */
const unsupportedNote =
  'not supported in this release (only new workbench entities and tighter field constraints are; see the README)';
const manifestFile = 'schema/collaboration-schema.json';

/** 清单里一个实体的键：`<命名空间>/<实体名>`。 */
const keyOf = (entity: { readonly namespace: string; readonly entity: string }) =>
  `${entity.namespace}/${entity.entity}`;

/**
 * 清单的形状：工作台实体 → 记录字段 → 取值类型（见 {@link SchemaLockEntry.entities}）。记录字段只取普通属性与单值关联的外键
 * （与 `schema.ts` 的记录模型相同），系统字段、计算属性与一对多 / 多对多关联不进记录，也不在其中。
 *
 * @param manifest - 已解析的清单
 * @returns 按清单顺序的形状
 */
export function schemaShape(manifest: SchemaManifest): SchemaLockEntry['entities'] {
  return Object.fromEntries(
    schemaModel(manifest).entities.map(entity => [
      keyOf(entity),
      Object.fromEntries(
        entity.fields.map(field => [
          field.name,
          field.descriptor.source === 'relation' ?
            `${field.descriptor.valueType} -> ${field.descriptor.relation.namespace}/${field.descriptor.relation.entity}`
          : field.descriptor.valueType
        ])
      )
    ])
  );
}

/**
 * 清单内容的指纹：`entities` 的规范化 JSON（键排序，实体与字段保持清单顺序）的 SHA-256。编号不在其中，键的顺序也不影响
 * （服务端以 jsonb 存清单，读回来键的顺序会变）。
 *
 * @param manifest - 清单
 * @returns `sha256:<64 位十六进制>`
 */
export async function schemaFingerprint(manifest: SchemaManifest): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(manifest.entities)));
  return `sha256:${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * 一份清单在指纹表里的那一行。
 *
 * @param manifest - 清单
 * @returns 编号、指纹与形状
 */
export async function schemaLockEntry(manifest: SchemaManifest): Promise<SchemaLockEntry> {
  return {
    schemaVersion: manifest.schemaVersion,
    fingerprint: await schemaFingerprint(manifest),
    entities: schemaShape(manifest)
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 指纹表一行的形状：编号、指纹与「实体 → 字段 → 取值类型」都是文本。 */
function parseEntry(value: unknown, index: number): SchemaLockEntry {
  const where = `schema lock versions[${index}]`;
  if (!isRecord(value)) throw new Error(`${where}: must be an object`);
  const { schemaVersion, fingerprint, entities } = value;
  if (typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion) || schemaVersion < 1)
    throw new Error(`${where}.schemaVersion: must be an integer ≥ 1`);
  if (typeof fingerprint !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(fingerprint))
    throw new Error(`${where}.fingerprint: must be "sha256:" followed by 64 hex digits`);
  const valid =
    isRecord(entities) &&
    Object.values(entities).every(
      fields => isRecord(fields) && Object.values(fields).every(type => typeof type === 'string')
    );
  if (!valid) throw new Error(`${where}.entities: must map "<namespace>/<entity>" to { field: valueType }`);
  return { schemaVersion, fingerprint, entities: entities as SchemaLockEntry['entities'] };
}

/**
 * 解析指纹表（读到的文件内容）：每一行形状正确，编号严格递增。
 *
 * @param value - `JSON.parse()` 的结果
 * @returns 指纹表
 * @throws Error 形状不对或编号没有严格递增，消息指出是哪一行
 */
export function parseSchemaLock(value: unknown): SchemaLock {
  if (!isRecord(value) || !Array.isArray(value['versions']))
    throw new Error('schema lock: must be an object with a "versions" array');
  const versions = value['versions'].map(parseEntry);
  versions.forEach((entry, index) => {
    if (index > 0 && entry.schemaVersion <= versions[index - 1].schemaVersion)
      throw new Error(`schema lock versions[${index}]: schema versions must be strictly increasing`);
  });
  return { versions };
}

/** 换了命名空间：同名实体出现在另一个命名空间里。 */
function movedTo(name: string, next: SchemaLockEntry['entities']): string | undefined {
  return Object.keys(next).find(key => key.split('/')[1] === name);
}

/** 一个已有实体的字段变化：少了、多了或改了取值类型。 */
function fieldChanges(
  entity: string,
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>
) {
  const lines: string[] = [];
  for (const [field, type] of Object.entries(before)) {
    const now = after[field];
    if (now === undefined) lines.push(`${entity}.${field}: field removed`);
    else if (now !== type) lines.push(`${entity}.${field}: value type changed from "${type}" to "${now}"`);
  }
  for (const field of Object.keys(after))
    if (!(field in before)) lines.push(`${entity}.${field}: field added to an existing workbench entity`);
  return lines;
}

/**
 * 相对指纹表里的一行，新清单里本轮不支持的变更：少了实体（含移出注册清单、换命名空间）、已有实体少了或多了字段、字段的取值类型
 * （含单值关联指向的实体）变了。新增实体与只改约束不在其中。
 *
 * @param previous - 指纹表里最高的那个编号（生成时）或新编号的前一个（门禁时）
 * @param next - 新清单
 * @returns 每一处变更一行，指出实体与字段并写明本轮不支持；为空表示可以登记
 */
export function unsupportedSchemaChanges(previous: SchemaLockEntry, next: SchemaManifest): string[] {
  const after = schemaShape(next);
  return Object.entries(previous.entities)
    .flatMap(([entity, fields]) => {
      const now = after[entity];
      if (now) return fieldChanges(entity, fields, now);
      const moved = movedTo(entity.split('/')[1], after);
      return [
        moved ?
          `${entity}: workbench entity moved to namespace "${moved.split('/')[0]}"`
        : `${entity}: workbench entity removed`
      ];
    })
    .map(line => `${line} — ${unsupportedNote}`);
}

/** 两份字段描述（或实体描述）里取值不同的键。 */
function changedKeys(expected: Record<string, unknown>, found: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(expected), ...Object.keys(found)])].filter(
    key => canonical(expected[key]) !== canonical(found[key])
  );
}

/** 一个实体的字段差异：缺的、多的与改了的键（`<实体>.<字段>.<键>: expected …, found …`）。 */
function entityDifferences(key: string, expected: Record<string, unknown>, found: Record<string, unknown>): string[] {
  const lines = changedKeys(expected, found)
    .filter(name => name !== 'fields')
    .map(name => `${key}.${name}: expected ${canonical(expected[name])}, found ${canonical(found[name])}`);
  const fieldsOf = (value: unknown) =>
    new Map(
      (Array.isArray(value) ? value : []).filter(isRecord).map(field => [String(field['field']), field] as const)
    );
  const want = fieldsOf(expected['fields']);
  const have = fieldsOf(found['fields']);
  for (const [name, field] of want) {
    const other = have.get(name);
    if (!other) lines.push(`${key}.${name}: missing`);
    else
      lines.push(
        ...changedKeys(field, other).map(
          item => `${key}.${name}.${item}: expected ${canonical(field[item])}, found ${canonical(other[item])}`
        )
      );
  }
  for (const name of have.keys()) if (!want.has(name)) lines.push(`${key}.${name}: unexpected`);
  if (!lines.length && canonical(expected['fields']) !== canonical(found['fields']))
    lines.push(`${key}: field order differs`);
  return lines;
}

/**
 * 清单与按注册清单生成的结果之间的差异（门禁「指出差异」）：编号、缺的与多的实体、实体与字段里改了的键、顺序。
 *
 * @param expected - 按注册清单生成的清单
 * @param found - 读到的清单文件内容（不可信）
 * @returns 每一处差异一行；为空表示一致
 */
export function manifestDifferences(expected: SchemaManifest, found: unknown): string[] {
  if (!isRecord(found) || !Array.isArray(found['entities']))
    return ['the manifest is not a JSON object with schemaVersion and entities'];
  const lines: string[] = [];
  if (found['schemaVersion'] !== expected.schemaVersion)
    lines.push(`schemaVersion: expected ${expected.schemaVersion}, found ${canonical(found['schemaVersion'])}`);
  const have = new Map(
    found['entities']
      .filter(isRecord)
      .map(entity => [`${String(entity['namespace'])}/${String(entity['entity'])}`, entity])
  );
  const want = new Map(expected.entities.map(entity => [keyOf(entity), entity as unknown as Record<string, unknown>]));
  for (const [key, entity] of want) {
    const other = have.get(key);
    lines.push(...(other ? entityDifferences(key, entity, other) : [`${key}: missing`]));
  }
  for (const key of have.keys()) if (!want.has(key)) lines.push(`${key}: unexpected`);
  if (!lines.length && canonical(expected.entities) !== canonical(found['entities']))
    lines.push('entity order differs');
  return lines;
}

/** 指纹表里编号最高的一行。 */
const latestOf = (lock: SchemaLock): SchemaLockEntry | undefined => lock.versions.at(-1);

/** 内容变了而编号没提高：指纹表里这个编号记着另一份内容。 */
const versionNotRaised = (version: number) =>
  `content changed but the schema version was not raised: version ${version} is already locked with different ` +
  'content; raise WORKBENCH_SCHEMA_VERSION in the three entities/workbench-entities.ts and run the generator again';

/**
 * 生成命令的判定：按注册清单生成的清单（编号是三端内置的编号）对照指纹表。编号已登记且内容相同时只写出清单；新编号且相对最高的
 * 编号只是新增实体或收紧约束时写出清单并追加一行；其余情形（内容变了而编号没提高、编号低于已登记的、编号提高了内容却没变、
 * 本轮不支持的变更）不写出清单、不追加指纹。
 *
 * @param generated - 按注册清单生成的清单
 * @param lock - 现有的指纹表
 * @returns 见 {@link SchemaGenerationPlan}
 */
export async function planSchemaGeneration(generated: SchemaManifest, lock: SchemaLock): Promise<SchemaGenerationPlan> {
  const version = generated.schemaVersion;
  const fingerprint = await schemaFingerprint(generated);
  const locked = lock.versions.find(entry => entry.schemaVersion === version);
  if (locked)
    return locked.fingerprint === fingerprint ?
        { kind: 'current', manifest: generated }
      : { kind: 'rejected', problems: [versionNotRaised(version)] };
  const latest = latestOf(lock);
  if (latest && version < latest.schemaVersion)
    return {
      kind: 'rejected',
      problems: [`schema version ${version} is lower than the latest locked version ${latest.schemaVersion}`]
    };
  const unsupported = latest ? unsupportedSchemaChanges(latest, generated) : [];
  if (unsupported.length) return { kind: 'rejected', problems: unsupported };
  if (latest?.fingerprint === fingerprint)
    return {
      kind: 'rejected',
      problems: [`schema version raised to ${version} but the content is the same as version ${latest.schemaVersion}`]
    };
  return {
    kind: 'append',
    manifest: generated,
    lock: { versions: [...lock.versions, await schemaLockEntry(generated)] }
  };
}

/**
 * 门禁：清单文件就是按注册清单生成的结果，指纹表里有内置编号的那一行且内容相同、没有更高的编号，相对前一个编号没有本轮不支持的
 * 变更。三端的一致性用例与生成命令的 `--check` 都用它。
 *
 * @param generated - 按注册清单生成的清单（编号是三端内置的编号）
 * @param committed - 读到的清单文件内容；文件不在时为 undefined
 * @param lock - 指纹表
 * @returns 每一处问题一行；为空表示通过
 */
export async function checkSchemaManifest(
  generated: SchemaManifest,
  committed: unknown,
  lock: SchemaLock
): Promise<string[]> {
  const problems: string[] = [];
  if (committed === undefined) problems.push(`${manifestFile} is missing; run the generator`);
  else {
    const differences = manifestDifferences(generated, committed);
    if (differences.length)
      problems.push(
        `${manifestFile} differs from what the registration list generates:`,
        ...differences.map(line => `  ${line}`)
      );
  }
  const version = generated.schemaVersion;
  const locked = lock.versions.find(entry => entry.schemaVersion === version);
  if (!locked)
    problems.push(
      `the lock has no entry for schema version ${version}; raise WORKBENCH_SCHEMA_VERSION and run the generator`
    );
  else if (locked.fingerprint !== (await schemaFingerprint(generated))) problems.push(versionNotRaised(version));
  const latest = latestOf(lock);
  if (latest && latest.schemaVersion > version)
    problems.push(
      `the lock already has schema version ${latest.schemaVersion}, higher than the built-in version ${version}`
    );
  // 还没登记的新编号同样指出本轮不支持的变更：门禁与生成命令对同一份改动给出同样的原因（AC#10）
  const previous = lock.versions.filter(entry => entry.schemaVersion < version).at(-1);
  if (previous) problems.push(...unsupportedSchemaChanges(previous, generated));
  return problems;
}
