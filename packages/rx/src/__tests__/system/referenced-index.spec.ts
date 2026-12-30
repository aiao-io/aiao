/**
 * @fileoverview 复合外键引用着的旧列上缺唯一索引时（US-045）：哪些要建、哪些建不了、报错怎么写。
 */
import { describe, expect, it } from 'vitest';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { type EntityForeignKeyMetadataOptions, PropertyType } from '../../entity/metadata-options.interface.js';
import type { EntityMetadata } from '../../entity/metadata.interface.js';
import { getEntityMetadata } from '../../rx-utils.js';
import { MigrationSchemaLog } from '../../system/migration-schema-log.js';
import {
  assertIndexesReplaceable,
  planReferencedIndexes,
  type ReferencedColumns,
  referencedColumnsOf,
  type ReferencedIndexDeclaration,
  referencedKeyOf,
  type UnindexedReference
} from '../../system/referenced-index.js';

@Entity({
  name: 'KeyOrg',
  namespace: 'key',
  properties: [
    { name: 'region', type: PropertyType.string, columnName: 'region_code' },
    { name: 'code', type: PropertyType.string }
  ]
})
class KeyOrg extends EntityBase {}

const references = (
  name: Uncapitalize<string>,
  ...mappedProperties: [string, ...string[]]
): EntityForeignKeyMetadataOptions => ({
  name,
  properties: mappedProperties.map(field => (field === 'id' ? 'orgId' : field)) as [string, ...string[]],
  mappedEntity: 'KeyOrg',
  mappedNamespace: 'key',
  mappedProperties
});

@Entity({
  name: 'KeyOwner',
  namespace: 'key',
  properties: [
    { name: 'region', type: PropertyType.string },
    { name: 'code', type: PropertyType.string },
    { name: 'orgId', type: PropertyType.uuid }
  ],
  foreignKeys: [
    references('by_region_code', 'region', 'code'),
    references('by_code_region', 'code', 'region'),
    references('by_code', 'code'),
    references('by_id', 'id')
  ]
})
class KeyOwner extends EntityBase {}

const org = getEntityMetadata(KeyOrg);
const owner = getEntityMetadata(KeyOwner);
const table = (metadata: EntityMetadata, ...missing: string[]) => ({ metadata, missing, extra: [] });
const index = (name: string, ...columns: string[]): ReferencedIndexDeclaration => ({
  name,
  columns,
  unique: true,
  normalized: false
});
const names = (found: readonly ReferencedColumns[]) => found.map(({ foreignKey }) => foreignKey);

describe('复合外键引用的旧列', () => {
  it('写的是物理列名；引用主键的不列', () => {
    const found = referencedColumnsOf([owner], [table(org), table(owner)]);
    expect(found.map(({ foreignKey, columns }) => [foreignKey, columns])).toEqual([
      ['by_region_code', ['region_code', 'code']],
      ['by_code_region', ['code', 'region_code']],
      ['by_code', ['code']]
    ]);
    expect(found[0]).toMatchObject({ metadata: owner, target: org });
  });

  it('列还没补上的、引用的表不是旧表的，都不列', () => {
    expect(names(referencedColumnsOf([owner], [table(org, 'region_code')]))).toEqual(['by_code']);
    expect(referencedColumnsOf([owner], [table(owner)])).toEqual([]);
    expect(referencedKeyOf(table(org), ['region_code', undefined])).toBeUndefined();
    expect(referencedKeyOf(table(org), ['id'])).toBeUndefined();
  });
});

describe('缺的唯一索引', () => {
  interface Library {
    /** 库里已有的唯一索引 */
    readonly indexed?: readonly ReferencedIndexDeclaration[];
    /** 正被库里的外键用着的索引 */
    readonly occupied?: string;
    readonly duplicates?: number;
    readonly target?: EntityMetadata;
  }
  const plan = async (declared: readonly ReferencedIndexDeclaration[], library: Library = {}) => {
    const { indexed = [], occupied, duplicates = 0, target = org } = library;
    const { build, blocked } = await planReferencedIndexes(referencedColumnsOf([owner], [table(target)]), {
      dialect: 'sqlite',
      isIndexed: async ({ columns }, except) =>
        indexed.some(
          ({ name, columns: own }) =>
            !except.includes(name) && own.length === columns.length && own.every(column => columns.includes(column))
        ),
      isOccupied: async (_target, name) => name === occupied,
      declared: () => declared,
      countDuplicates: async () => duplicates
    });
    return { build: build.map(({ index: built }) => built), blocked };
  };
  const reasons = (blocked: readonly UnindexedReference[]) =>
    blocked.map(({ foreignKey, reason }) => [foreignKey, reason]);
  const pair = index('pair', 'code', 'region_code');
  const single = index('single', 'code');

  it('照声明建，不看列的先后；两条外键用同一个索引时只建一次', async () => {
    expect(await plan([pair, single])).toEqual({ build: [pair, single], blocked: [] });
  });

  it('库里已经有的不建，也不管声明没声明', async () => {
    expect(await plan([], { indexed: [index('by_hand', 'region_code', 'code'), single] })).toEqual({
      build: [],
      blocked: []
    });
  });

  it('有重复的值、没有声明、声明的是普通索引或归一化索引：都建不了', async () => {
    const duplicated = await plan([pair, single], { duplicates: 2 });
    expect(duplicated.build).toEqual([]);
    expect(duplicated.blocked.map(({ reason }) => reason)).toEqual(Array(3).fill({ kind: 'duplicated', groups: 2 }));
    const unusable = await plan([
      { ...pair, normalized: true },
      { ...single, unique: false }
    ]);
    expect(unusable.build).toEqual([]);
    expect(unusable.blocked.map(({ reason }) => reason)).toEqual(Array(3).fill({ kind: 'undeclared' }));
  });

  it('要建的索引会换掉同名的旧索引：另一条外键靠的正是旧的那个，就再给它找一个', async () => {
    const before = [index('key', 'region_code', 'code')];
    const renamed = index('key', 'code');
    expect(await plan([renamed, pair], { indexed: before })).toEqual({ build: [renamed, pair], blocked: [] });
    const { build, blocked } = await plan([renamed], { indexed: before });
    expect(build).toEqual([renamed]);
    expect(reasons(blocked)).toEqual([
      ['by_region_code', { kind: 'undeclared' }],
      ['by_code_region', { kind: 'undeclared' }]
    ]);
  });

  it('同名的旧索引正被库里的外键用着：不换', async () => {
    const before = [index('key', 'region_code', 'code')];
    const { build, blocked } = await plan([index('key', 'code')], { indexed: before, occupied: 'key' });
    expect(build).toEqual([]);
    expect(reasons(blocked)).toEqual([['by_code', { kind: 'occupied', name: 'key' }]]);
  });

  it('声明成高级索引的：点出约束名', async () => {
    @Entity({
      name: 'KeyOrg',
      namespace: 'key',
      properties: [
        { name: 'region', type: PropertyType.string, columnName: 'region_code' },
        { name: 'code', type: PropertyType.string }
      ],
      indexes: [{ name: 'pair', properties: ['region', 'code'], unique: true, method: 'btree' }]
    })
    class KeyOrgAdvanced extends EntityBase {}
    const { blocked } = await plan([single], { target: getEntityMetadata(KeyOrgAdvanced) });
    const advanced = { kind: 'advanced', name: expect.stringMatching(/^sx_/) };
    expect(reasons(blocked)).toEqual([
      ['by_region_code', advanced],
      ['by_code_region', advanced]
    ]);
  });

  it('要换掉的索引有外键正靠着：报错点名；没有就不报', () => {
    expect(() => assertIndexesReplaceable(org, [])).not.toThrow();
    const occupied = [
      { name: 'idx_a', columns: ['code'] },
      { name: 'idx_b', columns: ['region_code', 'code'] }
    ];
    expect(() => assertIndexesReplaceable(org, occupied)).toThrow(
      /换不了 key\/KeyOrg 的索引 idx_a、idx_b：.*给新的换一个名字/
    );
    expect(() => assertIndexesReplaceable(org, [{ name: 'idx_a', columns: ['old'] }])).toThrow(
      /外键引用着 old，实体已经没有声明.*直接在原来的列上改值/
    );
  });

  it('报错点名外键、列与原因；没有建不了的就不报', async () => {
    const log = new MigrationSchemaLog([KeyOrg, KeyOwner]);
    const { blocked } = await plan([pair], { duplicates: 3 });
    await expect(log.assertReferencesIndexed(blocked)).rejects.toThrow(
      /建不了 key\/KeyOwner 的表：复合外键 by_region_code 引用了 key\/KeyOrg 的 region_code、code，.*有 3 组重复的值.*\n.*\n.*by_code 引用了 key\/KeyOrg 的 code，.*没有声明外键用得上的唯一索引/
    );
    await expect(log.assertReferencesIndexed([])).resolves.toBeUndefined();
  });
});
