/**
 * schema 清单驱动的检查（US-322）：清单的形状校验与按清单检查合并结果（必填、唯一、引用、取值）。
 */
import { TeamCommitError } from '../commit-protocol.js';
import {
  assertTeamSchema,
  checkTeamRecords,
  demandNoFindings,
  teamRecordLookupOf,
  teamSystemFieldsOf
} from '../pull-checks.js';
import type { TeamSchemaManifest } from '../pull-protocol.js';
import type { TeamRecord } from '../pull-records.js';

const schema: TeamSchemaManifest = {
  version: 1,
  entities: [
    {
      namespace: 'public',
      entity: 'Price',
      fields: [
        { name: 'sku', required: true, unique: true },
        { name: 'amount', required: true },
        { name: 'currency', values: ['CNY', 'USD'] },
        { name: 'categoryId', references: { namespace: 'public', entity: 'Category' } }
      ]
    },
    { namespace: 'public', entity: 'Category', fields: [{ name: 'name', required: true }], systemFields: ['id'] }
  ]
};

const price = (entityId: string, fields: Record<string, unknown>): TeamRecord => ({
  namespace: 'public',
  entity: 'Price',
  entityId,
  fields: { id: entityId, ...fields }
});
const category = (entityId: string, name: string): TeamRecord => ({
  namespace: 'public',
  entity: 'Category',
  entityId,
  fields: { id: entityId, name }
});

function failure(work: () => unknown): TeamCommitError {
  let error: unknown;
  try {
    work();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

describe('assertTeamSchema：清单的形状', () => {
  it('合规的清单通过', () => {
    expect(() => assertTeamSchema(schema)).not.toThrow();
  });

  it.each([
    ['版本不是正整数', { ...schema, version: 0 }, '$.version'],
    ['多余的键', { ...schema, extra: 1 }, '$'],
    [
      '实体名不是标识',
      { version: 1, entities: [{ namespace: 'public', entity: '1x', fields: [] }] },
      '$.entities[0].entity'
    ],
    [
      '字段重名',
      { version: 1, entities: [{ namespace: 'p', entity: 'A', fields: [{ name: 'x' }, { name: 'x' }] }] },
      '$.entities[0].fields'
    ],
    [
      '取值集合为空',
      { version: 1, entities: [{ namespace: 'p', entity: 'A', fields: [{ name: 'x', values: [] }] }] },
      '$.entities[0].fields[0].values'
    ],
    [
      '实体重复',
      {
        version: 1,
        entities: [
          { namespace: 'p', entity: 'A', fields: [] },
          { namespace: 'p', entity: 'A', fields: [] }
        ]
      },
      '$.entities'
    ],
    [
      '引用清单外的实体',
      {
        version: 1,
        entities: [
          { namespace: 'p', entity: 'A', fields: [{ name: 'b', references: { namespace: 'p', entity: 'B' } }] }
        ]
      },
      '$.entities.A.b.references'
    ]
  ])('%s：invalid，指出位置', (_name, manifest, path) => {
    const error = failure(() => assertTeamSchema(manifest));
    expect(error.details).toEqual({ problem: 'invalid_schema', path });
  });

  it('系统字段：实体自己声明的优先，缺省是主键与审计字段', () => {
    const system = teamSystemFieldsOf(schema);
    expect(system(price('p', {}), 'updatedAt')).toBe(true);
    expect(system(category('c', ''), 'updatedAt')).toBe(false);
    expect(system({ namespace: 'x', entity: 'Other', entityId: 'o' }, 'createdBy')).toBe(true);
  });
});

describe('checkTeamRecords：按清单检查合并结果', () => {
  it('合规的记录没有发现', async () => {
    const records = [category('c1', '水果'), price('p1', { sku: 'A', amount: 1, currency: 'CNY', categoryId: 'c1' })];
    expect(await checkTeamRecords(schema, records, [], teamRecordLookupOf(records))).toEqual([]);
  });

  it('必填、取值、清单外的字段与实体：逐条列出，按记录、字段与问题排序', async () => {
    const records = [
      price('p1', { sku: '', currency: 'EUR', note: 'x' }),
      { namespace: 'public', entity: 'Ghost', entityId: 'g1', fields: {} }
    ];
    expect(await checkTeamRecords(schema, records, [], teamRecordLookupOf(records))).toEqual([
      { namespace: 'public', entity: 'Ghost', entityId: 'g1', problem: 'unknown_entity', field: null },
      { namespace: 'public', entity: 'Price', entityId: 'p1', problem: 'required', field: 'amount' },
      { namespace: 'public', entity: 'Price', entityId: 'p1', problem: 'value', field: 'currency' },
      { namespace: 'public', entity: 'Price', entityId: 'p1', problem: 'unknown_field', field: 'note' },
      { namespace: 'public', entity: 'Price', entityId: 'p1', problem: 'required', field: 'sku' }
    ]);
  });

  it('唯一：与同实体的另一条记录重复时两条都报；只与自己相同不算', async () => {
    const records = [price('p1', { sku: 'A', amount: 1 }), price('p2', { sku: 'A', amount: 2 })];
    const findings = await checkTeamRecords(schema, records, [], teamRecordLookupOf(records));
    expect(findings.map(item => [item.entityId, item.problem])).toEqual([
      ['p1', 'unique'],
      ['p2', 'unique']
    ]);
    const alone = [price('p1', { sku: 'A', amount: 1 })];
    expect(await checkTeamRecords(schema, alone, [], teamRecordLookupOf(alone))).toEqual([]);
  });

  it('引用：指向不存在的记录、删掉的记录仍被引用', async () => {
    const dangling = [price('p1', { sku: 'A', amount: 1, categoryId: 'missing' })];
    expect(await checkTeamRecords(schema, dangling, [], teamRecordLookupOf(dangling))).toEqual([
      { namespace: 'public', entity: 'Price', entityId: 'p1', problem: 'reference', field: 'categoryId' }
    ]);
    const remaining = [price('p1', { sku: 'A', amount: 1, categoryId: 'c1' })];
    const deleted = [{ namespace: 'public', entity: 'Category', entityId: 'c1' }];
    expect(await checkTeamRecords(schema, [], deleted, teamRecordLookupOf(remaining))).toEqual([
      { namespace: 'public', entity: 'Price', entityId: 'p1', problem: 'reference', field: 'categoryId' }
    ]);
  });

  it('有发现时拒绝并列出不合法的记录（至多 100 条，带总数）', () => {
    const findings = Array.from({ length: 120 }, (_, index) => ({
      namespace: 'public',
      entity: 'Price',
      entityId: `p${index}`,
      problem: 'required' as const,
      field: 'sku'
    }));
    const error = failure(() => demandNoFindings(findings, '不合法'));
    expect(error.code).toBe('invalid');
    expect(error.details['problem']).toBe('schema_violations');
    expect(error.details['total']).toBe(120);
    expect(error.details['violations']).toHaveLength(100);
    expect(() => demandNoFindings([], 'ok')).not.toThrow();
  });
});

describe('US-340 清单的取值规则：类型、格式、范围与步长', () => {
  const typed: TeamSchemaManifest = {
    version: 1,
    entities: [
      {
        namespace: 'public',
        entity: 'Price',
        fields: [
          { name: 'stock', type: 'integer', min: 1, max: 100 },
          { name: 'ratio', type: 'number', min: 0, step: 0.1 },
          { name: 'label', type: 'string' },
          { name: 'contact', type: 'string', format: 'email' },
          { name: 'site', type: 'string', format: 'url' },
          { name: 'phone', type: 'string', format: 'phone' },
          { name: 'ref', type: 'string', format: 'uuid' },
          { name: 'active', type: 'boolean' },
          { name: 'listed', type: 'date' },
          { name: 'size', type: 'string', values: ['S', 'M'] }
        ]
      }
    ]
  };
  const findings = async (fields: Record<string, unknown>) => {
    const records = [price('p1', fields)];
    const found = await checkTeamRecords(typed, records, [], teamRecordLookupOf(records));
    return found.map(item => [item.field, item.problem]);
  };

  it('带规则的清单通过形状校验；规则配错的逐项指出位置', () => {
    expect(() => assertTeamSchema(typed)).not.toThrow();
    const field = (rule: Record<string, unknown>) => ({
      version: 1,
      entities: [{ namespace: 'p', entity: 'A', fields: [{ name: 'x', ...rule }] }]
    });
    const at = (rule: Record<string, unknown>) => failure(() => assertTeamSchema(field(rule))).details['path'];
    expect(at({ type: 'money' })).toBe('$.entities[0].fields[0].type');
    expect(at({ format: 'email' })).toBe('$.entities[0].fields[0].format');
    expect(at({ type: 'number', format: 'email' })).toBe('$.entities[0].fields[0].format');
    expect(at({ type: 'string', format: 'fax' })).toBe('$.entities[0].fields[0].format');
    expect(at({ type: 'string', min: 1 })).toBe('$.entities[0].fields[0].min');
    expect(at({ min: 1 })).toBe('$.entities[0].fields[0].min');
    expect(at({ type: 'number', max: Number.POSITIVE_INFINITY })).toBe('$.entities[0].fields[0].max');
    expect(at({ type: 'number', min: 5, max: 1 })).toBe('$.entities[0].fields[0].max');
    expect(at({ type: 'number', step: 0 })).toBe('$.entities[0].fields[0].step');
    expect(at({ type: 'integer', step: '1' })).toBe('$.entities[0].fields[0].step');
  });

  it('合规的取值没有发现；空值只归必填管', async () => {
    expect(
      await findings({
        stock: 100,
        ratio: 0.3,
        label: '',
        contact: 'a@b.cn',
        site: 'https://example.com/x',
        phone: '+86 (10) 1234-5678',
        ref: 'AAAAAAAA-0000-4000-8000-000000000001',
        active: 0,
        listed: '2026-12-18T08:00:00+08:00',
        size: 'M'
      })
    ).toEqual([]);
    expect(await findings({ stock: null, listed: '' })).toEqual([]);
  });

  it('类型不对是 type，格式不对是 format，越界或不在步长刻度上是 range；每个字段至多一条', async () => {
    expect(
      await findings({
        stock: 3.5,
        ratio: 0.35,
        label: 7,
        contact: 'a @b.cn',
        site: 'not a url',
        phone: 'call me',
        ref: 'p1',
        active: 'yes',
        listed: '2026-02-30',
        size: 7
      })
    ).toEqual([
      ['active', 'type'],
      ['contact', 'format'],
      ['label', 'type'],
      ['listed', 'type'],
      ['phone', 'format'],
      ['ratio', 'range'],
      ['ref', 'format'],
      ['site', 'format'],
      ['size', 'type'],
      ['stock', 'type']
    ]);
    expect(await findings({ stock: 101, ratio: -0.1 })).toEqual([
      ['ratio', 'range'],
      ['stock', 'range']
    ]);
    expect(await findings({ stock: 0, size: 'L', listed: 'not-a-date', active: 2 })).toEqual([
      ['active', 'type'],
      ['listed', 'type'],
      ['size', 'value'],
      ['stock', 'range']
    ]);
  });

  it('唯一值按规范化之后比较：布尔的 1 与 true、同一时刻的不同日期写法相同；不带类型的字段照旧按原值', async () => {
    const unique: TeamSchemaManifest = {
      version: 1,
      entities: [
        {
          namespace: 'public',
          entity: 'Price',
          fields: [
            { name: 'featured', type: 'boolean', unique: true },
            { name: 'launch', type: 'date', unique: true },
            { name: 'raw', unique: true }
          ]
        }
      ]
    };
    const records = [
      price('p1', { featured: true, launch: '2026-12-18', raw: true }),
      price('p2', { featured: 1, launch: '2026-12-18T00:00:00Z', raw: 1 }),
      price('p3', { featured: false, launch: '2026-12-18T08:00:00+08:00' }),
      price('p4', { featured: 0, launch: '2026-12-18T08:00:00' })
    ];
    const found = await checkTeamRecords(unique, records, [], teamRecordLookupOf(records));
    expect(found.map(item => [item.entityId, item.field, item.problem])).toEqual([
      ['p1', 'featured', 'unique'],
      ['p1', 'launch', 'unique'],
      ['p2', 'featured', 'unique'],
      ['p2', 'launch', 'unique'],
      ['p3', 'featured', 'unique'],
      ['p3', 'launch', 'unique'],
      ['p4', 'featured', 'unique']
    ]);
  });

  it('取值集合按同一套规范化比较：布尔字段收 1 当 true，日期字段按时刻；不带类型的字段照旧按原值', async () => {
    const valued: TeamSchemaManifest = {
      version: 1,
      entities: [
        {
          namespace: 'public',
          entity: 'Price',
          fields: [
            { name: 'flag', type: 'boolean', values: [true] },
            { name: 'day', type: 'date', values: ['2026-12-18T00:00:00.000Z'] },
            { name: 'raw', values: [true] }
          ]
        }
      ]
    };
    const records = [
      price('p1', { flag: 1, day: '2026-12-18', raw: true }),
      price('p2', { flag: 0, day: '2026-12-19', raw: 1 })
    ];
    const found = await checkTeamRecords(valued, records, [], teamRecordLookupOf(records));
    expect(found.map(item => [item.entityId, item.field, item.problem])).toEqual([
      ['p2', 'day', 'value'],
      ['p2', 'flag', 'value'],
      ['p2', 'raw', 'value']
    ]);
  });

  it('内存视图按类型规范化查找：给了类型按规范化的取值，不给照旧按原值', async () => {
    const records = [price('p1', { featured: 1, launch: '2026-12-18T08:00:00+08:00' })];
    const lookup = teamRecordLookupOf(records);
    const entity = { namespace: 'public', entity: 'Price' };
    expect(await lookup.byField(entity, 'featured', [true], 'boolean')).toHaveLength(1);
    expect(await lookup.byField(entity, 'featured', [true])).toHaveLength(0);
    expect(await lookup.byField(entity, 'launch', ['2026-12-18T00:00:00.000Z'], 'date')).toHaveLength(1);
    expect(await lookup.byField(entity, 'launch', ['2026-12-18T00:00:00.000Z'])).toHaveLength(0);
  });
});
