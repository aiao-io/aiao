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
