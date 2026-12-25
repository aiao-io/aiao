/**
 * Admin 数据模式清单翻成平台的清单（ADMIN-US-290 阶段 C，构建计划 C11、C12、T9）：翻出来的清单平台的解析收下；Admin 的检查与平台的
 * 检查在同一批记录上拦下的是同一批位置（检查语料：随机历史编辑、规划夹具、唯一日期与布尔、每种格式）。两边的差异逐条列出：
 * Admin 更严的由扩展的合并阻塞 `ext:checks` 补上（C11），平台更严的要在平台 US-340 修掉之后才能经平台执行（S5）。
 */
import {
  describeEntityFields,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  type EntityMetadataResolver
} from '@aiao/rx';
import { TeamCommitError, type TeamRecordKey, type TeamSchemaManifest } from '@aiao/rx-plugin-team';
import {
  assertTeamSchema,
  checkTeamRecords,
  type TeamRecord,
  type TeamRecordLookup
} from '@aiao/rx-plugin-team/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkRecords, duplicatePlaces } from '../checks.js';
import { twinSchema } from '../client/team-entities.testing.js';
import type { Check, Records, SchemaManifest, Value } from '../model.js';
import { planningSchema, uniqueFormsSchema } from '../planning.testing.js';
import { choose, pick, randomEdit, seeded } from '../random.testing.js';
import { canonical } from '../records.js';
import { namespaceOf, parseSchemaManifest, schemaModel } from '../schema.js';
import { assetSchema } from '../schema.testing.js';
import { adminErrorOf, contestedPlaces } from '../team-commands/errors.js';
import { teamRecordsOf } from './team-keys.js';
import { teamSchemaOf } from './team-schema.js';

/** 每种取值类型与会约束取值的格式各一个字段。 */
@Entity({
  name: 'Form',
  namespace: 'forms',
  tableName: 'form',
  displayName: '表单',
  properties: [
    { name: 'title', type: PropertyType.string, required: true, unique: true, displayName: '标题' },
    { name: 'mail', type: PropertyType.string, format: { kind: 'email' }, nullable: true, displayName: '邮箱' },
    { name: 'site', type: PropertyType.string, format: { kind: 'url' }, nullable: true, displayName: '网址' },
    {
      name: 'secure',
      type: PropertyType.string,
      format: { kind: 'url', schemes: ['https'] },
      nullable: true,
      displayName: '安全网址'
    },
    { name: 'phone', type: PropertyType.string, format: { kind: 'phone' }, nullable: true, displayName: '电话' },
    { name: 'note', type: PropertyType.string, format: { kind: 'multilineText' }, nullable: true, displayName: '备注' },
    { name: 'ref', type: PropertyType.uuid, unique: true, nullable: true, displayName: '外部标识' },
    { name: 'kind', type: PropertyType.enum, enum: ['a', 'b'], nullable: true, displayName: '类别' },
    {
      name: 'price',
      type: PropertyType.number,
      format: { kind: 'currency', currency: 'CNY', min: 0, max: 1000, step: 0.01 },
      nullable: true,
      displayName: '价格'
    },
    {
      name: 'share',
      type: PropertyType.number,
      format: { kind: 'percentage', scale: '0..1' },
      nullable: true,
      displayName: '占比'
    },
    {
      name: 'stars',
      type: PropertyType.integer,
      format: { kind: 'rating', min: 1, max: 5, step: 1 },
      nullable: true,
      displayName: '评分'
    },
    {
      name: 'minutes',
      type: PropertyType.number,
      format: { kind: 'duration', unit: 'min', min: 0 },
      nullable: true,
      displayName: '时长'
    },
    { name: 'count', type: PropertyType.integer, nullable: true, displayName: '数量' },
    { name: 'flag', type: PropertyType.boolean, unique: true, nullable: true, displayName: '标记' },
    {
      name: 'day',
      type: PropertyType.date,
      format: { kind: 'dateTime', display: 'date' },
      nullable: true,
      displayName: '日期'
    },
    { name: 'label', type: PropertyType.string, unique: true, nullable: true, displayName: '标签' }
  ],
  relations: [
    {
      name: 'parent',
      displayName: '上级',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Form',
      mappedProperty: 'children'
    },
    {
      name: 'peer',
      displayName: '同级',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Form',
      mappedProperty: 'peers',
      nullable: true
    },
    { name: 'children', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Form', mappedProperty: 'parent' },
    { name: 'peers', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Form', mappedProperty: 'peer' }
  ]
})
class Form extends EntityBase {}

const formsSchema: SchemaManifest = (() => {
  const metadata = getEntityMetadata(Form);
  const resolve: EntityMetadataResolver = (entity, namespace) =>
    entity === metadata.name && namespace === metadata.namespace ? metadata : undefined;
  return parseSchemaManifest(
    JSON.parse(JSON.stringify({ schemaVersion: 4, entities: [describeEntityFields(metadata, resolve)] }))
  );
})();

/** 产品的数据模式清单（三端注册清单生成的结果）。 */
const productSchema = parseSchemaManifest(
  JSON.parse(
    readFileSync(new URL('../../../../rx-admin-template/schema/collaboration-schema.json', import.meta.url), 'utf8')
  )
);

/** 内存里的记录视图（平台 `checkTeamRecords()` 的查询接口）。 */
function lookupOf(records: readonly TeamRecord[], schema: TeamSchemaManifest): TeamRecordLookup {
  const fieldType = (entity: Pick<TeamRecordKey, 'namespace' | 'entity'>, field: string) =>
    schema.entities
      .find(item => item.namespace === entity.namespace && item.entity === entity.entity)
      ?.fields.find(item => item.name === field)?.type;
  const normalized = (type: string | undefined, value: unknown) => {
    if (type === 'boolean' && (value === 0 || value === 1)) return value === 1;
    const zoned = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
    if (type === 'date' && typeof value === 'string' && zoned.test(value) && Number.isFinite(Date.parse(value)))
      return new Date(Date.parse(value)).toISOString();
    return value;
  };
  return {
    byField: async (entity, field, values, type) => {
      const wanted = new Set(values.map(value => canonical(normalized(type, value) as Value)));
      return records.filter(
        record =>
          record.namespace === entity.namespace &&
          record.entity === entity.entity &&
          Object.hasOwn(record.fields, field) &&
          wanted.has(canonical(normalized(fieldType(entity, field), record.fields[field]) as Value))
      );
    },
    get: async keys =>
      records.filter(record =>
        keys.some(
          key => key.namespace === record.namespace && key.entity === record.entity && key.entityId === record.entityId
        )
      )
  };
}

/** 两边在同一批记录上的检查：Admin 的位置（`记录/字段`）与平台的位置。 */
async function bothChecks(manifest: SchemaManifest, records: Records) {
  const schema = teamSchemaOf(manifest);
  const team = teamRecordsOf(records, namespaceOf(manifest));
  const findings = await checkTeamRecords(schema, team, [], lookupOf(team, schema));
  const admin = [...new Set(checkRecords(manifest, records).map(check => `${check.recordId}/${check.field}`))].sort();
  const platform = [...new Set(findings.map(item => `${item.entityId}/${item.field ?? '$record'}`))].sort();
  return { admin, platform };
}

/** 平台在这批记录上的发现，按一键合并的回应换成 Admin 的检查（浏览器的那一份，至多 100 处）。 */
async function repliedChecks(manifest: SchemaManifest, records: Records): Promise<readonly Check[]> {
  const schema = teamSchemaOf(manifest);
  const team = teamRecordsOf(records, namespaceOf(manifest));
  const findings = await checkTeamRecords(schema, team, [], lookupOf(team, schema));
  if (findings.length === 0) return [];
  const error = new TeamCommitError('blocked', '合并条件没满足', {
    reasons: ['checks_failed'],
    conflicts: [],
    findings
  });
  // 这批记录全是改动过的，合并结果就是它们自己
  const duplicates = duplicatePlaces(manifest, records, contestedPlaces(error, 'merge_branch'));
  const facts = { command: 'merge_branch', schema: manifest, records, duplicates } as const;
  const { checkCount, checks } = adminErrorOf(error, 'answered', facts).details;
  expect(checks).toHaveLength(Math.min(Number(checkCount), 100));
  return checks as Check[];
}

/** 一个实体的一个字段的随机取值池：各种类型、空串与只含空白的文本、格式对与不对的、日期写法、布尔的 0 / 1。 */
const pool: readonly Value[] = [
  null,
  '',
  '   ',
  'a',
  'b',
  'x@y.cn',
  'not mail',
  'https://example.com/x',
  'ftp://example.com',
  '+86 (10) 1234',
  '1',
  'c5b4f2f0-1e2d-4c3b-9a8f-0a1b2c3d4e5f',
  'C5B4F2F0-1E2D-4C3B-9A8F-0A1B2C3D4E5F',
  0,
  1,
  0.5,
  1.25,
  3,
  -1,
  2000,
  true,
  false,
  '2026-03-01',
  '2026-02-30',
  '2026-03-01T08:00:00+08:00',
  '2026-03-01T00:00:00.000Z'
];

/** 按清单造一批随机记录：每个实体几条，每个字段一半概率出现；关联指向已有记录、不存在的记录或空。 */
function randomRecords(manifest: SchemaManifest, seed: number): Records {
  const next = seeded(seed);
  const model = schemaModel(manifest);
  const records: Records = {};
  const ids = model.entities.flatMap(entity =>
    Array.from({ length: 1 + pick(next, 4) }, (_, index) => ({ entity, id: `${entity.entity}-${seed}-${index}` }))
  );
  for (const { entity, id } of ids) {
    const fields: Record<string, Value> = {};
    for (const field of entity.fields) {
      if (next() < 0.4) continue;
      if (field.target === undefined) fields[field.name] = choose(next, pool);
      else {
        const targets = ids.filter(item => item.entity.entity === field.target).map(item => item.id);
        fields[field.name] = choose(next, [...targets, ...targets, `${field.target}-missing`, null]);
      }
    }
    records[id] = { entity: entity.entity, fields };
  }
  return records;
}

/** 资产：随机历史编辑（类型不对、空值、删字段、换实体）。 */
function assetRecords(seed: number): Records {
  const next = seeded(seed);
  let serial = 0;
  let records: Records = {};
  for (let step = 0; step < 4 + pick(next, 12); step++) records = randomEdit(next, records, () => ++serial);
  return records;
}

/** 唯一日期与布尔：同一时刻的不同写法、0 / 1 与 false / true、时刻不确定的写法。 */
const slotRecords: Records = Object.fromEntries(
  [
    '2026-03-01',
    '2026-03-01T00:00:00.000Z',
    '2026-03-01T08:00:00+08:00',
    '2026-03-01T08:30:00Z',
    '2026-03-01T08:00:00',
    '2026-03-01 08:00:00Z'
  ].map((startsAt, index) => [
    `s${index}`,
    { entity: 'Slot', fields: { startsAt, pinned: [0, 1, true, false][index % 4] } }
  ])
);

/**
 * 两边已知的差异（检查语料里出现的全部）。只含空白的文本不再是差异：Admin 当作缺失（必填报错，取值规则与唯一都不查），翻出来的平台
 * 清单带 `blankText: 'empty'`（平台 US-340 的后续，D-45 第 4 项），平台同样对待。
 * - `first-holder`：唯一字段的重复取值，Admin 不报按标识排第一的持有者，平台每个持有者都报（两边都拦，平台多报一处位置）。
 * - `url-scheme`：网址限定了协议，平台的格式不带协议（Admin 更严，`ext:checks` 补上）。
 * - `one-to-one`：一对一关联的外键，翻出来的平台清单不标唯一（{@link teamSchemaOf} 写明了原因），`ext:checks` 补上。
 */
type Difference = 'first-holder' | 'one-to-one' | 'url-scheme';

/** 只含空白的文本（Admin 的 `isMissing()` 与 `blankText: 'empty'` 的平台都当作缺失）。 */
const isBlank = (value: Value | undefined) => typeof value === 'string' && value.length > 0 && value.trim() === '';

/** 一处只在一边出现的位置属于哪种已知差异；都不是为 `null`。 */
function differenceOf(
  manifest: SchemaManifest,
  records: Records,
  place: string,
  side: 'admin' | 'platform'
): Difference | null {
  const [recordId, field] = place.split('/');
  const row = records[recordId];
  const descriptor = schemaModel(manifest).entity(row.entity)?.field(field)?.descriptor;
  const value = row.fields[field];
  if (side === 'admin' && descriptor?.source === 'relation' && descriptor.relation.kind === '1:1') return 'one-to-one';
  if (side === 'admin')
    return descriptor !== undefined && 'format' in descriptor && descriptor.format?.kind === 'url' ?
        'url-scheme'
      : null;
  if (!descriptor?.unique) return null;
  const holders = Object.entries(records)
    .filter(([, other]) => other.entity === row.entity && canonical(other.fields[field]) === canonical(value))
    .map(([id]) => id)
    .sort();
  return holders[0] === recordId ? 'first-holder' : null;
}

/** 跑一批语料：只在一边出现的位置各属哪种已知差异，以及平台拦下、Admin 放行的样本。 */
async function corpus(samples: readonly { manifest: SchemaManifest; records: Records }[]) {
  const seen = new Set<Difference>();
  const unexplained: string[] = [];
  const platformOnly: { readonly index: number; readonly places: readonly string[] }[] = [];
  for (const [index, { manifest, records }] of samples.entries()) {
    const { admin, platform } = await bothChecks(manifest, records);
    const sides = [
      ...admin.filter(item => !platform.includes(item)).map(place => ({ place, side: 'admin' as const })),
      ...platform.filter(item => !admin.includes(item)).map(place => ({ place, side: 'platform' as const }))
    ];
    for (const { place, side } of sides) {
      const kind = differenceOf(manifest, records, place, side);
      if (kind === null) unexplained.push(`#${index} ${side}-only ${place}`);
      else seen.add(kind);
    }
    if (platform.length > 0 && admin.length === 0) platformOnly.push({ index, places: platform });
  }
  return { seen, unexplained, platformOnly, samples };
}

/** 一对一关联：两条资产指向同一条备机。 */
const twinRecords: Records = {
  c: { entity: 'AssetCategory', fields: { name: '电脑' } },
  ...Object.fromEntries(
    [
      ['a', 'spare'],
      ['b', 'spare'],
      ['spare', null]
    ].map(([id, twinId]) => [
      id,
      { entity: 'Asset', fields: { name: `资产 ${id}`, status: 'in-use', categoryId: 'c', twinId } }
    ])
  )
};

/** 检查语料：随机历史编辑（资产）、规划夹具、每种格式、产品清单的随机记录、唯一日期与布尔、一对一关联。 */
const checkCorpus = [
  ...Array.from({ length: 80 }, (_, seed) => ({ manifest: assetSchema, records: assetRecords(seed + 1) })),
  ...Array.from({ length: 80 }, (_, seed) => ({
    manifest: planningSchema,
    records: randomRecords(planningSchema, seed + 1)
  })),
  ...Array.from({ length: 80 }, (_, seed) => ({
    manifest: formsSchema,
    records: randomRecords(formsSchema, seed + 1)
  })),
  ...Array.from({ length: 40 }, (_, seed) => ({
    manifest: productSchema,
    records: randomRecords(productSchema, seed + 1)
  })),
  { manifest: uniqueFormsSchema, records: slotRecords },
  { manifest: twinSchema, records: twinRecords }
];

describe('清单翻译（T9）', () => {
  it('产品清单、资产、规划、唯一日期与布尔、每种格式：翻出来的清单平台的解析都收下', () => {
    for (const manifest of [productSchema, assetSchema, planningSchema, uniqueFormsSchema, formsSchema])
      expect(() => assertTeamSchema(teamSchemaOf(manifest))).not.toThrow();
  });

  it('版本、命名空间、系统字段、关联、类型、取值集合、格式与数值范围', () => {
    const schema = teamSchemaOf(formsSchema);
    expect(schema.version).toBe(4);
    expect(schema.blankText).toBe('empty');
    const [form] = schema.entities;
    expect(form.namespace).toBe('forms');
    expect(form.systemFields).toEqual(['createdAt', 'updatedAt', 'createdBy', 'updatedBy']);
    const field = (name: string) => form.fields.find(item => item.name === name);
    expect(field('title')).toEqual({ name: 'title', required: true, unique: true, type: 'string' });
    expect(field('mail')).toEqual({ name: 'mail', type: 'string', format: 'email' });
    expect(field('secure')).toEqual({ name: 'secure', type: 'string', format: 'url' });
    expect(field('ref')).toEqual({ name: 'ref', unique: true, type: 'string', format: 'uuid' });
    expect(field('kind')).toEqual({ name: 'kind', type: 'string', values: ['a', 'b'] });
    expect(field('price')).toEqual({ name: 'price', type: 'number', min: 0, max: 1000, step: 0.01 });
    expect(field('share')).toEqual({ name: 'share', type: 'number', min: 0, max: 1 });
    expect(field('stars')).toEqual({ name: 'stars', type: 'integer', min: 1, max: 5, step: 1 });
    expect(field('note')).toEqual({ name: 'note', type: 'string' });
    expect(field('day')).toEqual({ name: 'day', type: 'date' });
    expect(field('parentId')).toEqual({
      name: 'parentId',
      required: true,
      references: { namespace: 'forms', entity: 'Form' }
    });
    expect(field('peerId')).toEqual({ name: 'peerId', references: { namespace: 'forms', entity: 'Form' } });
  });
});

describe('检查语料：Admin 的检查与平台的发现（C11，T9）', () => {
  it('只在一边出现的位置都是已知差异，三种都出现过', async () => {
    const { seen, unexplained } = await corpus(checkCorpus);
    expect(unexplained).toEqual([]);
    expect([...seen].sort()).toEqual(['first-holder', 'one-to-one', 'url-scheme']);
  });

  it('一键合并的回应里平台的发现换成 Admin 的检查：Admin 在同一处报的说明都在，每种规则都出现过；没有多出的，少的只有翻不进平台清单的两种', async () => {
    const seen = new Set<string>();
    const wrong: string[] = [];
    const extra = new Set<string>();
    const missing = new Set<Difference | null>();
    // 随机取值里没有不在步长刻度上的数值，补一条
    const offStep: Records = { f1: { entity: 'Form', fields: { title: 'x', parentId: 'f1', price: 0.005 } } };
    for (const [index, { manifest, records }] of [
      ...checkCorpus,
      { manifest: formsSchema, records: offStep }
    ].entries()) {
      const admin = checkRecords(manifest, records);
      const replied = await repliedChecks(manifest, records);
      const messagesAt = (checks: readonly Check[], { recordId, field }: Check) =>
        checks.filter(check => check.recordId === recordId && check.field === field).map(({ message }) => message);
      expect(replied, `#${index}`).toHaveLength(admin.filter(check => messagesAt(replied, check).length > 0).length);
      for (const check of admin) {
        const messages = messagesAt(replied, check);
        if (messages.length === 0)
          missing.add(differenceOf(manifest, records, `${check.recordId}/${check.field}`, 'admin'));
        if (messages.length === 0) continue;
        seen.add(check.message);
        if (!messages.includes(check.message))
          wrong.push(`#${index} ${check.recordId}/${check.field}: ${messages.join('、')} ≠ ${check.message}`);
      }
      for (const check of replied) if (!messagesAt(admin, check).includes(check.message)) extra.add(check.message);
    }
    expect([...extra]).toEqual([]);
    expect([...missing].sort()).toEqual(['one-to-one', 'url-scheme']);
    expect(wrong).toEqual([]);
    expect([...seen].sort()).toEqual(
      [
        '必填文本不能为空',
        '必填项不能为空',
        '日期不能为空',
        '名称必须唯一',
        '取值必须唯一',
        '关联记录不存在',
        '必须为布尔值',
        '必须为文本',
        '必须为数字',
        '必须为整数',
        '必须为非负数',
        '数值小于允许的最小值',
        '数值大于允许的最大值',
        '数值不在允许的刻度上',
        '日期无效',
        '取值不在允许范围内',
        '邮箱格式无效',
        '电话号码格式无效',
        '链接格式无效',
        '标识格式无效'
      ].sort()
    );
  });

  it('没有平台拦下、Admin 放行的样本：只含空白的文本两边都当作缺失（D-45 第 4 项）', async () => {
    const { platformOnly, samples } = await corpus(checkCorpus);
    expect(platformOnly).toEqual([]);
    const blanks = samples.flatMap(({ records }) =>
      Object.values(records).flatMap(row => Object.values(row.fields).filter(value => isBlank(value)))
    );
    expect(blanks.length).toBeGreaterThan(0);
    const blank: Records = {
      f1: { entity: 'Form', fields: { title: 'x', parentId: 'f1', label: '  ', count: '  ' } },
      f2: { entity: 'Form', fields: { title: 'y', parentId: 'f1', label: '  ' } }
    };
    expect(await bothChecks(formsSchema, blank)).toEqual({ admin: [], platform: [] });
    const required: Records = { f1: { entity: 'Form', fields: { title: '  ', parentId: 'f1' } } };
    expect(await bothChecks(formsSchema, required)).toEqual({ admin: ['f1/title'], platform: ['f1/title'] });
  });

  it('唯一日期与布尔按同一规则归一：同一时刻的不同写法、0 / 1 与 false / true 两边都算重复，平台多报第一个持有者', async () => {
    const { admin, platform } = await bothChecks(uniqueFormsSchema, slotRecords);
    expect(admin).toEqual(['s1/startsAt', 's2/pinned', 's2/startsAt', 's3/pinned', 's4/pinned', 's5/pinned']);
    expect(platform.filter(item => !admin.includes(item))).toEqual(['s0/pinned', 's0/startsAt', 's1/pinned']);
    expect(admin.filter(item => !platform.includes(item))).toEqual([]);
  });

  it('网址限定协议：只有 Admin 拦下（ext:checks 补上）', async () => {
    const records: Records = {
      f1: { entity: 'Form', fields: { title: 'x', parentId: 'f1', secure: 'http://example.com' } }
    };
    expect(await bothChecks(formsSchema, records)).toEqual({ admin: ['f1/secure'], platform: [] });
  });
});
